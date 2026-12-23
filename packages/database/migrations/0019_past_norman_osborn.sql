CREATE UNIQUE INDEX "household_agreement_scope_uidx" ON "household_agreement" USING btree ("id","household_id");
--> statement-breakpoint
ALTER TABLE public.household_agreement_participant
  ADD CONSTRAINT household_agreement_participant_version_fk
  FOREIGN KEY (version_id, agreement_id)
  REFERENCES public.household_agreement_version(id, agreement_id);
--> statement-breakpoint
ALTER TABLE public.household_agreement_participant
  ADD CONSTRAINT household_agreement_participant_membership_fk
  FOREIGN KEY (membership_id, household_id, application_user_id)
  REFERENCES public.household_membership(id, household_id, application_user_id);
--> statement-breakpoint
ALTER TABLE public.household_agreement_participant
  ADD CONSTRAINT household_agreement_participant_agreement_fk
  FOREIGN KEY (agreement_id, household_id)
  REFERENCES public.household_agreement(id, household_id);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_household_agreement_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agreement versions are immutable'; END IF;
  IF OLD.id <> NEW.id OR OLD.agreement_id <> NEW.agreement_id OR OLD.version <> NEW.version
     OR OLD.proposed_by_user_id <> NEW.proposed_by_user_id OR OLD.proposed_at <> NEW.proposed_at THEN
    RAISE EXCEPTION 'agreement version terms are immutable';
  END IF;
  IF OLD.state <> NEW.state AND NOT (
    (OLD.state = 'proposed' AND NEW.state IN ('active', 'rejected', 'withdrawn')) OR
    (OLD.state = 'active' AND NEW.state = 'superseded')
  ) THEN RAISE EXCEPTION 'invalid agreement version transition'; END IF;
  RETURN NEW;
END;
$function$;
--> statement-breakpoint
CREATE TRIGGER household_agreement_version_immutable
BEFORE UPDATE OR DELETE ON public.household_agreement_version
FOR EACH ROW EXECUTE FUNCTION public.guard_household_agreement_version();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guard_household_agreement_version() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_household_agreement_participant()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
DECLARE version_state text;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agreement participant history is immutable'; END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF OLD.version_id <> NEW.version_id OR OLD.agreement_id <> NEW.agreement_id OR
     OLD.household_id <> NEW.household_id OR OLD.membership_id <> NEW.membership_id OR
     OLD.application_user_id <> NEW.application_user_id OR
     OLD.weight_basis_points <> NEW.weight_basis_points THEN
    RAISE EXCEPTION 'agreement terms and participant identity are immutable';
  END IF;
  SELECT version.state INTO version_state FROM public.household_agreement_version AS version
   WHERE version.id = OLD.version_id;
  IF version_state <> 'proposed' OR OLD.consent <> 'pending' OR
     NEW.consent NOT IN ('confirmed', 'rejected') OR NEW.decided_at IS NULL THEN
    RAISE EXCEPTION 'invalid agreement consent transition';
  END IF;
  RETURN NEW;
END;
$function$;
--> statement-breakpoint
CREATE TRIGGER household_agreement_participant_immutable
BEFORE INSERT OR UPDATE OR DELETE ON public.household_agreement_participant
FOR EACH ROW EXECUTE FUNCTION public.guard_household_agreement_participant();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guard_household_agreement_participant() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.propose_household_agreement(
  p_actor_id uuid, p_household_id uuid, p_agreement_id uuid, p_version_id uuid,
  p_expected_active_version_id uuid, p_participants jsonb, p_now timestamptz
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE participant_ids uuid[];
DECLARE active_version_id uuid;
DECLARE next_version integer;
DECLARE agreement_row public.household_agreement%ROWTYPE;
DECLARE participant_row record;
DECLARE weight_total integer := 0;
DECLARE agreement_exists boolean := false;
BEGIN
  IF jsonb_typeof(p_participants) <> 'array' OR jsonb_array_length(p_participants) < 2 THEN RETURN 'invalid-terms'; END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_participants) AS entries(item)
              GROUP BY item->>'membershipId' HAVING pg_catalog.count(*) > 1) THEN RETURN 'invalid-terms'; END IF;
  BEGIN
    SELECT pg_catalog.array_agg(membership.application_user_id ORDER BY membership.application_user_id)
      INTO participant_ids
      FROM pg_catalog.jsonb_array_elements(p_participants) AS entries(item)
      JOIN public.household_membership AS membership
        ON membership.id = (item->>'membershipId')::uuid AND membership.household_id = p_household_id;
  EXCEPTION WHEN invalid_text_representation THEN RETURN 'invalid-terms'; END;
  IF participant_ids IS NULL OR pg_catalog.cardinality(participant_ids) <> jsonb_array_length(p_participants) THEN RETURN 'not-participant'; END IF;
  IF NOT p_actor_id = ANY(participant_ids) THEN RETURN 'not-participant'; END IF;
  FOR participant_row IN SELECT DISTINCT user_id FROM pg_catalog.unnest(participant_ids) AS users(user_id) ORDER BY user_id LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(participant_row.user_id::text, 4815162342));
  END LOOP;
  FOR participant_row IN SELECT DISTINCT user_id FROM pg_catalog.unnest(participant_ids) AS users(user_id) ORDER BY user_id LOOP
    IF NOT public.lock_active_application_user(participant_row.user_id) THEN RETURN 'account-inactive'; END IF;
  END LOOP;
  PERFORM target.id FROM public.household AS target WHERE target.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM 1 FROM public.household_membership AS selected
   WHERE selected.application_user_id = p_actor_id AND selected.household_id = p_household_id
     AND selected.is_selected AND selected.ended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN 'not-selected'; END IF;
  SELECT existing.* INTO agreement_row FROM public.household_agreement AS existing
   WHERE existing.household_id = p_household_id FOR UPDATE;
  agreement_exists := FOUND;
  IF agreement_exists THEN
    SELECT version.id INTO active_version_id FROM public.household_agreement_version AS version
     WHERE version.agreement_id = agreement_row.id AND version.state = 'active';
    IF active_version_id IS DISTINCT FROM p_expected_active_version_id THEN RETURN 'conflict'; END IF;
    IF EXISTS (SELECT 1 FROM public.household_agreement_version AS version
                WHERE version.agreement_id = agreement_row.id AND version.state = 'proposed') THEN RETURN 'pending-proposal'; END IF;
  ELSIF p_expected_active_version_id IS NOT NULL THEN RETURN 'conflict';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_participants) AS entries(item)
      LEFT JOIN public.household_membership AS membership
        ON membership.id = (item->>'membershipId')::uuid AND membership.household_id = p_household_id
      LEFT JOIN public.application_user AS account ON account.id = membership.application_user_id
     WHERE membership.ended_at IS NOT NULL OR account.active IS DISTINCT FROM true
  ) THEN RETURN 'membership-ended'; END IF;
  IF agreement_exists AND active_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.household_agreement_participant AS participant
      JOIN public.household_membership AS membership ON membership.id = participant.membership_id
     WHERE participant.version_id = active_version_id AND participant.application_user_id = p_actor_id AND membership.ended_at IS NULL
  ) THEN RETURN 'not-participant'; END IF;
  FOR participant_row IN SELECT item FROM pg_catalog.jsonb_array_elements(p_participants) AS entries(item) LOOP
    IF jsonb_typeof(participant_row.item->'weightBasisPoints') <> 'number' OR
       (participant_row.item->>'weightBasisPoints') !~ '^[0-9]+$' OR
       (participant_row.item->>'weightBasisPoints')::integer NOT BETWEEN 1 AND 9999 THEN RETURN 'invalid-terms'; END IF;
    weight_total := weight_total + (participant_row.item->>'weightBasisPoints')::integer;
  END LOOP;
  IF weight_total <> 10000 THEN RETURN 'invalid-terms'; END IF;
  IF NOT agreement_exists THEN
    INSERT INTO public.household_agreement(id, household_id, created_by_user_id, created_at)
      VALUES (p_agreement_id, p_household_id, p_actor_id, p_now);
    SELECT existing.* INTO agreement_row FROM public.household_agreement AS existing
     WHERE existing.household_id = p_household_id FOR UPDATE;
  END IF;
  SELECT coalesce(pg_catalog.max(version.version), 0) + 1 INTO next_version
    FROM public.household_agreement_version AS version WHERE version.agreement_id = agreement_row.id;
  INSERT INTO public.household_agreement_version(id, agreement_id, version, state, proposed_by_user_id, proposed_at)
    VALUES (p_version_id, agreement_row.id, next_version, 'proposed', p_actor_id, p_now);
  INSERT INTO public.household_agreement_participant(
    version_id, agreement_id, household_id, membership_id, application_user_id, weight_basis_points, consent
  )
  SELECT p_version_id, agreement_row.id, p_household_id, membership.id,
         membership.application_user_id, (item->>'weightBasisPoints')::integer, 'pending'
    FROM pg_catalog.jsonb_array_elements(p_participants) AS entries(item)
    JOIN public.household_membership AS membership ON membership.id = (item->>'membershipId')::uuid
   ORDER BY membership.application_user_id;
  RETURN 'proposed';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.propose_household_agreement(uuid,uuid,uuid,uuid,uuid,jsonb,timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.decide_household_agreement(p_actor_id uuid, p_version_id uuid, p_decision text, p_now timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE agreement_row public.household_agreement%ROWTYPE;
DECLARE version_row public.household_agreement_version%ROWTYPE;
DECLARE actor_membership_id uuid;
DECLARE pending_count integer;
BEGIN
  IF p_decision NOT IN ('confirm', 'reject') THEN RETURN 'invalid-terms'; END IF;
  SELECT agreement.* INTO agreement_row FROM public.household_agreement AS agreement
    JOIN public.household_agreement_version AS version ON version.agreement_id = agreement.id WHERE version.id = p_version_id;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text, 4815162342));
  IF NOT public.lock_active_application_user(p_actor_id) THEN RETURN 'account-inactive'; END IF;
  PERFORM target.id FROM public.household AS target WHERE target.id = agreement_row.household_id FOR UPDATE;
  SELECT version.* INTO version_row FROM public.household_agreement_version AS version WHERE version.id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;
  SELECT participant.membership_id INTO actor_membership_id
    FROM public.household_agreement_participant AS participant
    JOIN public.household_membership AS membership ON membership.id = participant.membership_id
   WHERE participant.version_id = p_version_id AND participant.application_user_id = p_actor_id AND membership.ended_at IS NULL FOR SHARE OF membership;
  IF actor_membership_id IS NULL THEN RETURN 'membership-ended'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_membership AS membership WHERE membership.id = actor_membership_id AND membership.is_selected) THEN RETURN 'not-selected'; END IF;
  IF version_row.state <> 'proposed' THEN
    IF EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant WHERE participant.version_id = p_version_id AND participant.membership_id = actor_membership_id AND ((p_decision = 'confirm' AND participant.consent = 'confirmed') OR (p_decision = 'reject' AND participant.consent = 'rejected'))) THEN RETURN 'replayed'; END IF;
    RETURN 'terminal';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant WHERE participant.version_id = p_version_id AND participant.membership_id = actor_membership_id AND participant.consent = 'pending') THEN RETURN 'conflict'; END IF;
  UPDATE public.household_agreement_participant AS participant SET consent = CASE WHEN p_decision = 'confirm' THEN 'confirmed' ELSE 'rejected' END, decided_at = p_now
   WHERE participant.version_id = p_version_id AND participant.membership_id = actor_membership_id;
  IF p_decision = 'reject' THEN
    UPDATE public.household_agreement_version AS version SET state = 'rejected', terminal_at = p_now WHERE version.id = p_version_id;
    RETURN 'rejected';
  END IF;
  SELECT pg_catalog.count(*)::integer INTO pending_count FROM public.household_agreement_participant AS participant WHERE participant.version_id = p_version_id AND participant.consent <> 'confirmed';
  IF pending_count > 0 THEN RETURN 'confirmed'; END IF;
  UPDATE public.household_agreement_version AS prior SET state = 'superseded',
    effective_until = least(p_now, coalesce((SELECT pg_catalog.min(membership.ended_at) FROM public.household_agreement_participant AS participant JOIN public.household_membership AS membership ON membership.id = participant.membership_id WHERE participant.version_id = prior.id AND membership.ended_at IS NOT NULL), p_now))
   WHERE prior.agreement_id = agreement_row.id AND prior.state = 'active';
  UPDATE public.household_agreement_version AS current SET state = 'active', effective_from = p_now WHERE current.id = p_version_id;
  RETURN 'activated';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.decide_household_agreement(uuid,uuid,text,timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.withdraw_household_agreement_proposal(p_actor_id uuid, p_version_id uuid, p_now timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE agreement_row public.household_agreement%ROWTYPE;
DECLARE version_row public.household_agreement_version%ROWTYPE;
BEGIN
  SELECT agreement.* INTO agreement_row FROM public.household_agreement AS agreement
    JOIN public.household_agreement_version AS version ON version.agreement_id = agreement.id WHERE version.id = p_version_id;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text, 4815162342));
  IF NOT public.lock_active_application_user(p_actor_id) THEN RETURN 'account-inactive'; END IF;
  PERFORM target.id FROM public.household AS target WHERE target.id = agreement_row.household_id FOR UPDATE;
  SELECT version.* INTO version_row FROM public.household_agreement_version AS version WHERE version.id = p_version_id FOR UPDATE;
  IF version_row.proposed_by_user_id <> p_actor_id THEN RETURN 'not-participant'; END IF;
  IF version_row.state = 'withdrawn' THEN RETURN 'replayed'; END IF;
  IF version_row.state <> 'proposed' THEN RETURN 'terminal'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant JOIN public.household_membership AS membership ON membership.id = participant.membership_id WHERE participant.version_id = p_version_id AND participant.application_user_id = p_actor_id AND membership.is_selected AND membership.ended_at IS NULL) THEN RETURN 'membership-ended'; END IF;
  UPDATE public.household_agreement_version AS version SET state = 'withdrawn', terminal_at = p_now WHERE version.id = p_version_id;
  RETURN 'withdrawn';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.withdraw_household_agreement_proposal(uuid,uuid,timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.list_my_household_agreements(p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE household_id_value uuid;
DECLARE membership_id_value uuid;
DECLARE agreement_row public.household_agreement%ROWTYPE;
DECLARE participant_access boolean;
DECLARE blocked_at timestamptz;
BEGIN
  SELECT membership.household_id, membership.id INTO household_id_value, membership_id_value
    FROM public.application_user AS account JOIN public.household_membership AS membership ON membership.application_user_id = account.id
   WHERE account.id = p_actor_id AND account.active AND membership.is_selected AND membership.ended_at IS NULL;
  IF household_id_value IS NULL THEN RETURN NULL; END IF;
  SELECT agreement.* INTO agreement_row FROM public.household_agreement AS agreement WHERE agreement.household_id = household_id_value;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('householdId', household_id_value, 'blocked', false, 'versions', '[]'::jsonb); END IF;
  SELECT EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant
                  WHERE participant.application_user_id = p_actor_id AND participant.membership_id = membership_id_value AND participant.agreement_id = agreement_row.id)
    INTO participant_access;
  IF NOT participant_access THEN RETURN NULL; END IF;
  SELECT pg_catalog.min(membership.ended_at) INTO blocked_at
    FROM public.household_agreement_version AS version JOIN public.household_agreement_participant AS participant ON participant.version_id = version.id
    JOIN public.household_membership AS membership ON membership.id = participant.membership_id
   WHERE version.agreement_id = agreement_row.id AND version.state = 'active' AND membership.ended_at IS NOT NULL;
  RETURN pg_catalog.jsonb_build_object('householdId', household_id_value, 'blocked', blocked_at IS NOT NULL, 'blockedAt', blocked_at,
    'versions', coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', version.id, 'version', version.version, 'state', version.state, 'proposedByUserId', version.proposed_by_user_id,
      'proposedAt', version.proposed_at, 'effectiveFrom', version.effective_from,
      'effectiveUntil', coalesce(version.effective_until, CASE WHEN version.state = 'active' THEN blocked_at ELSE NULL END),
      'terminalAt', version.terminal_at,
      'participants', (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('membershipId', participant.membership_id,
        'applicationUserId', participant.application_user_id, 'weightBasisPoints', participant.weight_basis_points,
        'consent', participant.consent, 'decidedAt', participant.decided_at) ORDER BY participant.application_user_id)
        FROM public.household_agreement_participant AS participant WHERE participant.version_id = version.id)) ORDER BY version.version DESC)
      FROM public.household_agreement_version AS version WHERE version.agreement_id = agreement_row.id), '[]'::jsonb));
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.list_my_household_agreements(uuid) FROM PUBLIC;
