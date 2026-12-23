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
  IF EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant
              WHERE participant.version_id = p_version_id AND participant.membership_id = actor_membership_id
                AND participant.consent = CASE WHEN p_decision = 'confirm' THEN 'confirmed' ELSE 'rejected' END) THEN
    RETURN 'replayed';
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
  IF EXISTS (
    SELECT 1 FROM public.household_agreement_participant AS participant
      JOIN public.household_membership AS membership ON membership.id = participant.membership_id
      JOIN public.application_user AS account ON account.id = participant.application_user_id
     WHERE participant.version_id = p_version_id AND (membership.ended_at IS NOT NULL OR NOT account.active)
  ) THEN RETURN 'membership-ended'; END IF;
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
  IF NOT EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant
                 JOIN public.household_membership AS membership ON membership.id = participant.membership_id
                 WHERE participant.version_id = p_version_id AND participant.application_user_id = p_actor_id
                   AND membership.is_selected AND membership.ended_at IS NULL) THEN RETURN 'membership-ended'; END IF;
  IF version_row.state = 'withdrawn' THEN RETURN 'replayed'; END IF;
  IF version_row.state <> 'proposed' THEN RETURN 'terminal'; END IF;
  UPDATE public.household_agreement_version AS version SET state = 'withdrawn', terminal_at = p_now WHERE version.id = p_version_id;
  RETURN 'withdrawn';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.withdraw_household_agreement_proposal(uuid,uuid,timestamptz) FROM PUBLIC;

