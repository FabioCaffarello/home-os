-- F11: Core owns Agreement policy; these capabilities lock authoritative facts
-- and conditionally persist Core-approved transitions in the caller's UoW.
CREATE OR REPLACE FUNCTION public.lock_household_agreement_proposal_facts_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_participant_membership_ids uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE user_ids uuid[];
DECLARE user_id uuid;
DECLARE actor_active boolean;
DECLARE household_exists boolean;
DECLARE membership_facts jsonb := '[]'::jsonb;
DECLARE agreement_facts jsonb;
DECLARE agreement_exists boolean := false;
DECLARE actor_membership uuid;
DECLARE actor_selected boolean;
DECLARE denied jsonb;
BEGIN
  -- Bound discovery before acquiring any other account's locks.
  SELECT EXISTS (SELECT 1 FROM public.application_user WHERE id = p_actor_user_id AND active)
    INTO actor_active;
  denied := jsonb_build_object('actorActive', actor_active, 'agreementExists', false,
    'memberships', '[]'::jsonb, 'agreement', NULL);
  IF NOT actor_active OR coalesce(cardinality(p_participant_membership_ids), 0) NOT BETWEEN 2 AND 50
     OR NOT EXISTS (
       SELECT 1 FROM public.household_membership
        WHERE household_id = p_household_id AND application_user_id = p_actor_user_id
          AND ended_at IS NULL
     ) THEN RETURN denied; END IF;
  SELECT array_agg(candidate.user_id ORDER BY candidate.user_id)
    INTO user_ids
    FROM (
      SELECT DISTINCT users.user_id
        FROM (
          SELECT p_actor_user_id AS user_id
          UNION ALL
          SELECT membership.application_user_id
            FROM public.household_membership AS membership
           WHERE membership.id = ANY(p_participant_membership_ids)
             AND membership.household_id = p_household_id AND membership.ended_at IS NULL
        ) AS users
    ) AS candidate;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(user_id::text, 4815162342)
    );
  END LOOP;
  actor_active := public.lock_active_application_user(p_actor_user_id);
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    IF user_id <> p_actor_user_id THEN
      PERFORM public.lock_active_application_user(user_id);
    END IF;
  END LOOP;

  PERFORM household.id FROM public.household AS household
   WHERE household.id = p_household_id FOR UPDATE;
  household_exists := FOUND;
  IF household_exists THEN
    PERFORM membership.id
      FROM public.household_membership AS membership
     WHERE membership.ended_at IS NULL
       AND membership.household_id = p_household_id
       AND membership.application_user_id = ANY(coalesce(user_ids, ARRAY[p_actor_user_id]))
     ORDER BY membership.application_user_id, membership.household_id,
              membership.created_at, membership.id
     FOR SHARE;
  END IF;

  IF NOT actor_active THEN RETURN denied || jsonb_build_object('actorActive', false); END IF;
  SELECT id, is_selected INTO actor_membership, actor_selected
    FROM public.household_membership
   WHERE household_id = p_household_id AND application_user_id = p_actor_user_id AND ended_at IS NULL;
  IF NOT FOUND THEN RETURN denied; END IF;
  IF NOT actor_selected THEN RETURN denied || jsonb_build_object('actorNotSelected', true); END IF;
  IF (actor_membership = ANY(p_participant_membership_ids)) IS NOT TRUE OR EXISTS (
    SELECT 1 FROM public.household_agreement_version AS active_version
      JOIN public.household_agreement AS root ON root.id = active_version.agreement_id
     WHERE root.household_id = p_household_id AND active_version.state = 'active'
       AND NOT EXISTS (SELECT 1 FROM public.household_agreement_participant AS participant
         WHERE participant.version_id = active_version.id AND participant.membership_id = actor_membership)
  ) THEN RETURN denied || jsonb_build_object('actorExcluded', true); END IF;
  agreement_facts := public.list_my_household_agreements(p_actor_user_id);
  IF agreement_facts IS NULL THEN RETURN denied || jsonb_build_object('agreementExists', true); END IF;

  IF (SELECT count(*) FROM public.household_membership
       WHERE household_id = p_household_id AND ended_at IS NULL
         AND id = ANY(p_participant_membership_ids)) <> cardinality(p_participant_membership_ids)
    THEN RETURN denied; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'membershipId', requested.id,
      'accountActive', coalesce(account.active, false),
      'membership', CASE WHEN membership.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', membership.id, 'householdId', membership.household_id,
        'applicationUserId', membership.application_user_id,
        'role', membership.role, 'roleVersion', membership.role_version,
        'selected', membership.is_selected, 'createdAt', membership.created_at,
        'endedAt', membership.ended_at, 'endedByUserId', membership.ended_by_user_id,
        'endReason', membership.end_reason
      ) END
    ) ORDER BY requested.id), '[]'::jsonb)
    INTO membership_facts
    FROM unnest(p_participant_membership_ids) AS requested(id)
    LEFT JOIN public.household_membership AS membership
      ON membership.id = requested.id
     AND membership.household_id = p_household_id
    LEFT JOIN public.application_user AS account
      ON account.id = membership.application_user_id;

  SELECT EXISTS (
    SELECT 1 FROM public.household_agreement AS agreement
     WHERE agreement.household_id = p_household_id
  ) INTO agreement_exists;
  RETURN jsonb_build_object(
    'actorActive', actor_active,
    'agreementExists', agreement_exists,
    'memberships', membership_facts,
    'agreement', agreement_facts
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_agreement_proposal_facts_from_core(uuid, uuid, uuid[]) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.persist_household_agreement_proposal_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_agreement_id uuid,
  p_version_id uuid, p_expected_active_version_id uuid, p_sequence integer,
  p_proposed_at timestamptz, p_participants jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE agreement_id_value uuid;
DECLARE active_version_id uuid;
DECLARE next_sequence integer;
DECLARE user_ids uuid[];
DECLARE user_id uuid;
BEGIN
  IF p_participants IS NULL OR jsonb_typeof(p_participants) <> 'array'
     OR jsonb_array_length(p_participants) < 2
     OR jsonb_array_length(p_participants) > 50
     OR p_sequence IS NULL OR p_sequence < 1 OR p_proposed_at IS NULL
     OR (SELECT count(*) FROM jsonb_to_recordset(p_participants)
           AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
          WHERE participant."membershipId" IS NULL
             OR participant."applicationUserId" IS NULL
             OR participant."weightBasisPoints" IS NULL
             OR participant."weightBasisPoints" < 1
             OR participant."weightBasisPoints" > 9999) > 0
     OR (SELECT count(DISTINCT participant."membershipId")
           FROM jsonb_to_recordset(p_participants)
             AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer))
          <> jsonb_array_length(p_participants)
     OR (SELECT count(DISTINCT participant."applicationUserId")
           FROM jsonb_to_recordset(p_participants)
             AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer))
          <> jsonb_array_length(p_participants)
     OR (SELECT coalesce(sum(participant."weightBasisPoints"), 0)
           FROM jsonb_to_recordset(p_participants)
             AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer))
          <> 10000 THEN
    RETURN false;
  END IF;
  SELECT array_agg(candidate.user_id ORDER BY candidate.user_id)
    INTO user_ids
    FROM (SELECT DISTINCT users.user_id FROM (
      SELECT p_actor_user_id AS user_id
      UNION ALL
      SELECT participant."applicationUserId"
        FROM jsonb_to_recordset(p_participants)
          AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
    ) AS users) AS candidate;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(user_id::text, 4815162342)
    );
  END LOOP;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    IF user_id <> p_actor_user_id
       AND NOT public.lock_active_application_user(user_id) THEN
      RETURN false;
    END IF;
  END LOOP;
  PERFORM household.id FROM public.household AS household
   WHERE household.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.id IN (
     SELECT participant."membershipId"
       FROM jsonb_to_recordset(p_participants)
         AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
   )
     AND membership.household_id = p_household_id
   ORDER BY membership.application_user_id, membership.household_id,
            membership.created_at, membership.id
   FOR SHARE;
  IF NOT EXISTS (
    SELECT 1
      FROM jsonb_to_recordset(p_participants)
        AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
      JOIN public.household_membership AS membership
        ON membership.id = participant."membershipId"
       AND membership.household_id = p_household_id
       AND membership.application_user_id = participant."applicationUserId"
       AND membership.is_selected AND membership.ended_at IS NULL
     WHERE participant."applicationUserId" = p_actor_user_id
  ) THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM jsonb_to_recordset(p_participants)
        AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
     WHERE participant."applicationUserId" = p_actor_user_id
  ) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1
      FROM jsonb_to_recordset(p_participants)
        AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
      LEFT JOIN public.household_membership AS membership
        ON membership.id = participant."membershipId"
       AND membership.household_id = p_household_id
       AND membership.application_user_id = participant."applicationUserId"
       AND membership.ended_at IS NULL
      LEFT JOIN public.application_user AS account
        ON account.id = participant."applicationUserId"
     WHERE membership.id IS NULL OR account.active IS DISTINCT FROM true
  ) THEN RETURN false; END IF;

  SELECT agreement.id INTO agreement_id_value
    FROM public.household_agreement AS agreement
   WHERE agreement.household_id = p_household_id FOR UPDATE;
  IF FOUND AND agreement_id_value IS DISTINCT FROM p_agreement_id THEN RETURN false; END IF;
  SELECT version.id INTO active_version_id
    FROM public.household_agreement_version AS version
   WHERE version.agreement_id = agreement_id_value AND version.state = 'active';
  IF active_version_id IS DISTINCT FROM p_expected_active_version_id
     OR EXISTS (
       SELECT 1 FROM public.household_agreement_version AS version
        WHERE version.agreement_id = agreement_id_value AND version.state = 'proposed'
     ) THEN RETURN false; END IF;
  SELECT coalesce(max(version.version), 0) + 1 INTO next_sequence
    FROM public.household_agreement_version AS version
   WHERE version.agreement_id = agreement_id_value;
  IF next_sequence <> p_sequence THEN RETURN false; END IF;
  IF active_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.household_agreement_participant AS participant
      JOIN public.household_membership AS membership
        ON membership.id = participant.membership_id AND membership.ended_at IS NULL
     WHERE participant.version_id = active_version_id
       AND participant.application_user_id = p_actor_user_id
  ) THEN RETURN false; END IF;

  -- Household row lock serializes creation. No denial after the first write.
  IF agreement_id_value IS NULL THEN
    INSERT INTO public.household_agreement(id, household_id, created_by_user_id, created_at)
      VALUES (p_agreement_id, p_household_id, p_actor_user_id, p_proposed_at) RETURNING id INTO agreement_id_value;
  END IF;
  INSERT INTO public.household_agreement_version(
    id, agreement_id, version, state, proposed_by_user_id, proposed_at
  ) VALUES (
    p_version_id, agreement_id_value, p_sequence, 'proposed', p_actor_user_id, p_proposed_at
  );
  INSERT INTO public.household_agreement_participant(
    version_id, agreement_id, household_id, membership_id,
    application_user_id, weight_basis_points, consent
  )
  SELECT p_version_id, agreement_id_value, p_household_id,
         participant."membershipId", participant."applicationUserId",
         participant."weightBasisPoints", 'pending'
    FROM jsonb_to_recordset(p_participants)
      AS participant("membershipId" uuid, "applicationUserId" uuid, "weightBasisPoints" integer)
   ORDER BY participant."applicationUserId";
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_agreement_proposal_from_core(uuid, uuid, uuid, uuid, uuid, integer, timestamptz, jsonb) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.lock_household_agreement_decision_facts_from_core(
  p_actor_user_id uuid, p_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE initial_version record;
DECLARE participant_user_ids uuid[];
DECLARE user_ids uuid[];
DECLARE user_id uuid;
DECLARE actor_active boolean;
DECLARE agreement_facts jsonb;
DECLARE membership_facts jsonb := '[]'::jsonb;
DECLARE actor_selected boolean;
BEGIN
  SELECT version.agreement_id, agreement.household_id
    INTO initial_version
    FROM public.household_agreement_version AS version
    JOIN public.household_agreement AS agreement ON agreement.id = version.agreement_id
    JOIN public.household_agreement_participant AS actor
      ON actor.version_id = version.id AND actor.application_user_id = p_actor_user_id
   WHERE version.id = p_version_id;
  IF NOT FOUND THEN
    actor_active := public.lock_active_application_user(p_actor_user_id);
    RETURN jsonb_build_object('actorActive', actor_active, 'actorWasParticipant', false, 'memberships', '[]'::jsonb, 'agreement', NULL);
  END IF;
  SELECT array_agg(participant.application_user_id ORDER BY participant.application_user_id)
    INTO participant_user_ids
    FROM public.household_agreement_participant AS participant
   WHERE participant.version_id = p_version_id;
  SELECT array_agg(candidate.user_id ORDER BY candidate.user_id)
    INTO user_ids
    FROM (
      SELECT DISTINCT users.user_id
        FROM (
          SELECT p_actor_user_id AS user_id
          UNION ALL SELECT unnest(coalesce(participant_user_ids, ARRAY[]::uuid[]))
        ) AS users
    ) AS candidate;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(user_id::text, 4815162342)
    );
  END LOOP;
  actor_active := public.lock_active_application_user(p_actor_user_id);
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    IF user_id <> p_actor_user_id THEN
      PERFORM public.lock_active_application_user(user_id);
    END IF;
  END LOOP;
  PERFORM household.id FROM public.household AS household
   WHERE household.id = initial_version.household_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('actorActive', actor_active, 'actorWasParticipant', false, 'memberships', '[]'::jsonb, 'agreement', NULL);
  END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.id IN (
     SELECT participant.membership_id
       FROM public.household_agreement_participant AS participant
      WHERE participant.version_id = p_version_id
   )
     OR (membership.application_user_id = p_actor_user_id
         AND membership.household_id = initial_version.household_id
         AND membership.ended_at IS NULL)
   ORDER BY membership.application_user_id, membership.household_id,
            membership.created_at, membership.id
   FOR SHARE;
  PERFORM agreement.id FROM public.household_agreement AS agreement
   WHERE agreement.id = initial_version.agreement_id FOR UPDATE;
  PERFORM version.id FROM public.household_agreement_version AS version
   WHERE version.id = p_version_id FOR UPDATE;
  SELECT membership.is_selected INTO actor_selected
    FROM public.household_agreement_participant AS participant
    JOIN public.household_membership AS membership ON membership.id = participant.membership_id
   WHERE participant.version_id = p_version_id AND participant.application_user_id = p_actor_user_id
     AND membership.household_id = initial_version.household_id
     AND membership.application_user_id = p_actor_user_id AND membership.ended_at IS NULL;
  IF NOT actor_active OR actor_selected IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('actorActive', actor_active, 'actorWasParticipant', actor_active,
      'actorNotSelected', actor_selected IS FALSE, 'memberships', '[]'::jsonb, 'agreement', NULL);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'membershipId', participant.membership_id,
      'accountActive', coalesce(account.active, false),
      'membership', CASE WHEN membership.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', membership.id, 'householdId', membership.household_id,
        'applicationUserId', membership.application_user_id,
        'role', membership.role, 'roleVersion', membership.role_version,
        'selected', membership.is_selected, 'createdAt', membership.created_at,
        'endedAt', membership.ended_at, 'endedByUserId', membership.ended_by_user_id,
        'endReason', membership.end_reason
      ) END
    ) ORDER BY participant.membership_id), '[]'::jsonb)
    INTO membership_facts
    FROM public.household_agreement_participant AS participant
    LEFT JOIN public.household_membership AS membership
      ON membership.id = participant.membership_id
     AND membership.household_id = initial_version.household_id
     AND membership.application_user_id = participant.application_user_id
    LEFT JOIN public.application_user AS account
      ON account.id = participant.application_user_id
   WHERE participant.version_id = p_version_id;
  agreement_facts := public.list_my_household_agreements(p_actor_user_id);
  RETURN jsonb_build_object(
    'actorActive', actor_active,
    'actorWasParticipant', true,
    'memberships', membership_facts,
    'agreement', agreement_facts
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_agreement_decision_facts_from_core(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.persist_household_agreement_decision_from_core(
  p_actor_user_id uuid, p_version_id uuid, p_expected_version_state text,
  p_membership_id uuid, p_decision text, p_decided_at timestamptz,
  p_next_version_state text, p_effective_from timestamptz, p_terminal_at timestamptz,
  p_prior_active_version_id uuid, p_prior_effective_until timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE agreement_id_value uuid;
DECLARE household_id_value uuid;
DECLARE proposer_id uuid;
DECLARE proposed_at_value timestamptz;
DECLARE pending_count integer;
DECLARE exact_prior_end timestamptz;
DECLARE user_ids uuid[];
DECLARE user_id uuid;
BEGIN
  IF p_expected_version_state IS DISTINCT FROM 'proposed'
     OR p_decision NOT IN ('confirmed', 'rejected')
     OR p_next_version_state NOT IN ('proposed', 'active', 'rejected')
     OR p_decided_at IS NULL
     OR (p_decision = 'rejected' AND p_next_version_state <> 'rejected')
     OR (p_decision = 'confirmed' AND p_next_version_state = 'rejected')
     OR (p_next_version_state = 'active' AND p_decision <> 'confirmed')
     THEN
    RETURN false;
  END IF;
  SELECT version.agreement_id, agreement.household_id, version.proposed_by_user_id,
         version.proposed_at
    INTO agreement_id_value, household_id_value, proposer_id, proposed_at_value
    FROM public.household_agreement_version AS version
    JOIN public.household_agreement AS agreement ON agreement.id = version.agreement_id
   WHERE version.id = p_version_id AND version.state = p_expected_version_state;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT array_agg(candidate.user_id ORDER BY candidate.user_id)
    INTO user_ids
    FROM (SELECT DISTINCT users.user_id FROM (
      SELECT p_actor_user_id AS user_id
      UNION ALL
      SELECT participant.application_user_id
        FROM public.household_agreement_participant AS participant
       WHERE participant.version_id = p_version_id
    ) AS users) AS candidate;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(user_id::text, 4815162342)
    );
  END LOOP;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    IF p_next_version_state = 'active'
       AND user_id <> p_actor_user_id
       AND NOT public.lock_active_application_user(user_id) THEN
      RETURN false;
    END IF;
  END LOOP;
  PERFORM household.id FROM public.household AS household
   WHERE household.id = household_id_value FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.id IN (
     SELECT participant.membership_id
       FROM public.household_agreement_participant AS participant
      WHERE participant.version_id = p_version_id
   )
   ORDER BY membership.application_user_id, membership.household_id,
            membership.created_at, membership.id
   FOR SHARE;
  SELECT version.agreement_id, agreement.household_id, version.proposed_by_user_id,
         version.proposed_at
    INTO agreement_id_value, household_id_value, proposer_id, proposed_at_value
    FROM public.household_agreement_version AS version
    JOIN public.household_agreement AS agreement ON agreement.id = version.agreement_id
   WHERE version.id = p_version_id AND version.state = p_expected_version_state
   FOR UPDATE OF agreement, version;
  IF NOT FOUND OR p_decided_at < proposed_at_value THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.household_agreement_participant AS participant
      JOIN public.household_membership AS membership
        ON membership.id = participant.membership_id
       AND membership.household_id = household_id_value
       AND membership.application_user_id = p_actor_user_id
       AND membership.ended_at IS NULL AND membership.is_selected
     WHERE participant.version_id = p_version_id
       AND participant.membership_id = p_membership_id
       AND participant.application_user_id = p_actor_user_id
       AND participant.consent = 'pending'
  ) THEN RETURN false; END IF;
  IF p_next_version_state <> 'proposed' AND EXISTS (
    SELECT 1 FROM public.household_agreement_participant
     WHERE version_id = p_version_id AND decided_at > p_decided_at
  ) THEN RETURN false; END IF;
  IF p_next_version_state = 'proposed' THEN
    SELECT count(*) INTO pending_count
      FROM public.household_agreement_participant AS participant
     WHERE participant.version_id = p_version_id AND participant.consent <> 'confirmed';
    IF pending_count <= 1 THEN RETURN false; END IF;
  ELSIF p_next_version_state = 'active' THEN
    IF p_effective_from IS DISTINCT FROM p_decided_at
       OR p_terminal_at IS NOT NULL
       OR EXISTS (
         SELECT 1 FROM public.household_agreement_participant AS participant
          WHERE participant.version_id = p_version_id
            AND participant.membership_id <> p_membership_id
            AND participant.consent <> 'confirmed'
       )
       OR EXISTS (
         SELECT 1 FROM public.household_agreement_participant AS participant
          LEFT JOIN public.household_membership AS membership
            ON membership.id = participant.membership_id
           AND membership.household_id = household_id_value
           AND membership.application_user_id = participant.application_user_id
           AND membership.ended_at IS NULL
          LEFT JOIN public.application_user AS account
            ON account.id = participant.application_user_id
         WHERE participant.version_id = p_version_id
           AND (membership.id IS NULL OR account.active IS DISTINCT FROM true)
       ) THEN RETURN false; END IF;
    IF p_prior_active_version_id IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.household_agreement_version AS prior
         WHERE prior.agreement_id = agreement_id_value AND prior.state = 'active'
      ) THEN RETURN false; END IF;
    ELSE
      -- Validate Core's millisecond decision against the locked history, retaining
      -- the original PostgreSQL precision when the membership ended first.
      SELECT least(p_effective_from, (
        SELECT min(membership.ended_at)
          FROM public.household_agreement_participant AS participant
          JOIN public.household_membership AS membership ON membership.id = participant.membership_id
         WHERE participant.version_id = prior.id
      )) INTO exact_prior_end
        FROM public.household_agreement_version AS prior
       WHERE prior.id = p_prior_active_version_id
         AND prior.agreement_id = agreement_id_value AND prior.state = 'active'
         AND prior.effective_from < p_effective_from;
      IF NOT FOUND OR p_prior_effective_until IS DISTINCT FROM date_trunc('milliseconds', exact_prior_end)
        THEN RETURN false; END IF;
    END IF;
  ELSIF p_terminal_at IS DISTINCT FROM p_decided_at OR p_effective_from IS NOT NULL THEN
    RETURN false;
  END IF;

  UPDATE public.household_agreement_participant AS participant
     SET consent = p_decision, decided_at = p_decided_at
   WHERE participant.version_id = p_version_id
     AND participant.membership_id = p_membership_id
     AND participant.application_user_id = p_actor_user_id
     AND participant.consent = 'pending';
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_next_version_state = 'active' AND p_prior_active_version_id IS NOT NULL THEN
    UPDATE public.household_agreement_version AS prior
       SET state = 'superseded', effective_until = exact_prior_end
     WHERE prior.id = p_prior_active_version_id
       AND prior.agreement_id = agreement_id_value AND prior.state = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Locked prior agreement changed'; END IF;
  END IF;
  UPDATE public.household_agreement_version AS version
     SET state = p_next_version_state,
         effective_from = CASE WHEN p_next_version_state = 'active' THEN p_effective_from ELSE NULL END,
         terminal_at = CASE WHEN p_next_version_state = 'rejected' THEN p_terminal_at ELSE NULL END
   WHERE version.id = p_version_id AND version.agreement_id = agreement_id_value
     AND version.state = p_expected_version_state;
  IF NOT FOUND THEN RAISE EXCEPTION 'Locked proposal changed'; END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_agreement_decision_from_core(uuid, uuid, text, uuid, text, timestamptz, text, timestamptz, timestamptz, uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.persist_household_agreement_withdrawal_from_core(
  p_actor_user_id uuid, p_version_id uuid, p_membership_id uuid,
  p_expected_version_state text, p_terminal_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE agreement_id_value uuid;
DECLARE household_id_value uuid;
DECLARE proposed_at_value timestamptz;
DECLARE user_ids uuid[];
DECLARE user_id uuid;
BEGIN
  IF p_expected_version_state IS DISTINCT FROM 'proposed'
     OR p_terminal_at IS NULL THEN RETURN false; END IF;
  SELECT version.agreement_id, agreement.household_id, version.proposed_at
    INTO agreement_id_value, household_id_value, proposed_at_value
    FROM public.household_agreement_version AS version
    JOIN public.household_agreement AS agreement ON agreement.id = version.agreement_id
   WHERE version.id = p_version_id AND version.state = 'proposed';
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT array_agg(candidate.user_id ORDER BY candidate.user_id)
    INTO user_ids
    FROM (SELECT DISTINCT users.user_id FROM (
      SELECT p_actor_user_id AS user_id
      UNION ALL
      SELECT participant.application_user_id
        FROM public.household_agreement_participant AS participant
       WHERE participant.version_id = p_version_id
    ) AS users) AS candidate;
  FOREACH user_id IN ARRAY coalesce(user_ids, ARRAY[p_actor_user_id]) LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(user_id::text, 4815162342)
    );
  END LOOP;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  PERFORM household.id FROM public.household AS household
   WHERE household.id = household_id_value FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.id IN (
     SELECT participant.membership_id
       FROM public.household_agreement_participant AS participant
      WHERE participant.version_id = p_version_id
   )
   ORDER BY membership.application_user_id, membership.household_id,
            membership.created_at, membership.id
   FOR SHARE;
  SELECT version.agreement_id, agreement.household_id, version.proposed_at
    INTO agreement_id_value, household_id_value, proposed_at_value
    FROM public.household_agreement_version AS version
    JOIN public.household_agreement AS agreement ON agreement.id = version.agreement_id
   WHERE version.id = p_version_id AND version.state = 'proposed'
   FOR UPDATE OF agreement, version;
  IF NOT FOUND OR p_terminal_at < proposed_at_value
     OR EXISTS (SELECT 1 FROM public.household_agreement_participant
                 WHERE version_id = p_version_id AND decided_at > p_terminal_at)
     OR NOT EXISTS (
       SELECT 1 FROM public.household_agreement_participant AS participant
        JOIN public.household_membership AS membership
          ON membership.id = participant.membership_id
         AND membership.household_id = household_id_value
         AND membership.application_user_id = p_actor_user_id
         AND membership.ended_at IS NULL AND membership.is_selected
       WHERE participant.version_id = p_version_id
         AND participant.membership_id = p_membership_id
         AND participant.application_user_id = p_actor_user_id
     ) THEN RETURN false; END IF;
  UPDATE public.household_agreement_version AS version
     SET state = 'withdrawn', terminal_at = p_terminal_at
   WHERE version.id = p_version_id AND version.agreement_id = agreement_id_value
     AND version.state = p_expected_version_state;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_agreement_withdrawal_from_core(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint

-- F11 also repairs an F10 no-match path: a typed row can safely serialize NULL
-- when an opaque invitation digest does not resolve to a stored credential.
CREATE OR REPLACE FUNCTION public.lock_household_invitation_claim_facts_from_core(
  p_actor_user_id uuid, p_secret_digest text, p_now timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE actor_active boolean;
DECLARE initial_invitation public.household_invitation%ROWTYPE;
DECLARE current_invitation public.household_invitation%ROWTYPE;
DECLARE memberships jsonb := '[]'::jsonb;
DECLARE recent_failed_claims integer := 0;
DECLARE invitation_found boolean := false;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text, 4815162342)
  );
  actor_active := public.lock_active_application_user(p_actor_user_id);
  IF NOT actor_active THEN
    RETURN jsonb_build_object(
      'actorActive', false,
      'invitation', NULL,
      'applicantMemberships', '[]'::jsonb,
      'recentFailedClaims', 0
    );
  END IF;
  SELECT invitation.* INTO initial_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.secret_digest = p_secret_digest;
  IF FOUND THEN
    PERFORM household.id FROM public.household AS household
     WHERE household.id = initial_invitation.household_id FOR UPDATE;
    PERFORM membership.id
      FROM public.household_membership AS membership
     WHERE membership.application_user_id = p_actor_user_id
       AND membership.ended_at IS NULL
     ORDER BY membership.household_id, membership.created_at, membership.id
     FOR UPDATE;
    SELECT invitation.* INTO current_invitation
      FROM public.household_invitation AS invitation
     WHERE invitation.id = initial_invitation.id FOR UPDATE;
    invitation_found := FOUND;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', membership.id,
        'householdId', membership.household_id,
        'applicationUserId', membership.application_user_id,
        'role', membership.role,
        'roleVersion', membership.role_version,
        'selected', membership.is_selected,
        'createdAt', membership.created_at
      ) ORDER BY membership.household_id, membership.created_at, membership.id), '[]'::jsonb)
      INTO memberships
      FROM public.household_membership AS membership
     WHERE membership.application_user_id = p_actor_user_id
       AND membership.ended_at IS NULL;
  END IF;
  DELETE FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_actor_user_id
     AND attempt.attempted_at <= p_now - interval '15 minutes';
  SELECT count(*) INTO recent_failed_claims
    FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_actor_user_id
     AND attempt.attempted_at > p_now - interval '15 minutes';
  RETURN jsonb_build_object(
    'actorActive', actor_active,
    'invitation', CASE WHEN NOT invitation_found THEN NULL ELSE jsonb_build_object(
      'id', current_invitation.id,
      'householdId', current_invitation.household_id,
      'issuerId', current_invitation.issuer_user_id,
      'claimantId', current_invitation.claimant_user_id,
      'secretDigest', current_invitation.secret_digest,
      'state', current_invitation.state,
      'issuedAt', current_invitation.issued_at,
      'expiresAt', current_invitation.expires_at,
      'claimedAt', current_invitation.claimed_at,
      'decidedAt', current_invitation.decided_at,
      'decidedBy', current_invitation.decided_by_user_id
    ) END,
    'applicantMemberships', memberships,
    'recentFailedClaims', recent_failed_claims
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_invitation_claim_facts_from_core(uuid, text, timestamptz) FROM PUBLIC;
