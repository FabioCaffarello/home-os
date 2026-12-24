-- F10: expose transactionally locked Admission facts; Core makes all lifecycle decisions.
CREATE OR REPLACE FUNCTION public.lock_household_admission_decision_from_core(
  p_actor_user_id uuid, p_invitation_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE initial_invitation record;
DECLARE current_invitation record;
DECLARE first_user_id uuid;
DECLARE second_user_id uuid;
DECLARE actor_active boolean := false;
DECLARE applicant_active boolean := false;
DECLARE administrator jsonb;
DECLARE applicant_memberships jsonb := '[]'::jsonb;
BEGIN
  SELECT invitation.* INTO initial_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id;
  IF NOT FOUND THEN
    actor_active := public.lock_active_application_user(p_actor_user_id);
    RETURN jsonb_build_object(
      'staleFacts', false,
      'actorActive', actor_active, 'applicantActive', false,
      'invitation', NULL, 'administratorMembership', NULL,
      'applicantMemberships', '[]'::jsonb
    );
  END IF;

  first_user_id := p_actor_user_id;
  second_user_id := initial_invitation.claimant_user_id;
  IF second_user_id IS NOT NULL AND second_user_id < first_user_id THEN
    first_user_id := initial_invitation.claimant_user_id;
    second_user_id := p_actor_user_id;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(first_user_id::text, 4815162342)
  );
  IF second_user_id IS NOT NULL AND second_user_id <> first_user_id THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(second_user_id::text, 4815162342)
    );
  END IF;

  actor_active := public.lock_active_application_user(p_actor_user_id);
  IF initial_invitation.claimant_user_id IS NOT NULL THEN
    applicant_active := public.lock_active_application_user(initial_invitation.claimant_user_id);
  END IF;
  PERFORM household.id
    FROM public.household AS household
   WHERE household.id = initial_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'staleFacts', false,
      'actorActive', actor_active, 'applicantActive', applicant_active,
      'invitation', NULL, 'administratorMembership', NULL,
      'applicantMemberships', '[]'::jsonb
    );
  END IF;

  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.ended_at IS NULL
     AND (membership.application_user_id = p_actor_user_id
       OR membership.application_user_id = initial_invitation.claimant_user_id)
   ORDER BY membership.application_user_id, membership.household_id,
            membership.created_at, membership.id
   FOR UPDATE;

  SELECT invitation.* INTO current_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'staleFacts', false,
      'actorActive', actor_active, 'applicantActive', applicant_active,
      'invitation', NULL, 'administratorMembership', NULL,
      'applicantMemberships', '[]'::jsonb
    );
  END IF;
  IF current_invitation.claimant_user_id IS DISTINCT FROM initial_invitation.claimant_user_id THEN
    RETURN jsonb_build_object(
      'staleFacts', true,
      'actorActive', actor_active, 'applicantActive', false,
      'invitation', NULL, 'administratorMembership', NULL,
      'applicantMemberships', '[]'::jsonb
    );
  END IF;

  SELECT jsonb_build_object(
      'id', membership.id, 'householdId', membership.household_id,
      'applicationUserId', membership.application_user_id,
      'role', membership.role, 'roleVersion', membership.role_version,
      'selected', membership.is_selected, 'createdAt', membership.created_at
    ) INTO administrator
    FROM public.household_membership AS membership
   WHERE membership.household_id = current_invitation.household_id
     AND membership.application_user_id = p_actor_user_id
     AND membership.role = 'administrator' AND membership.ended_at IS NULL;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', membership.id, 'householdId', membership.household_id,
      'applicationUserId', membership.application_user_id,
      'role', membership.role, 'roleVersion', membership.role_version,
      'selected', membership.is_selected, 'createdAt', membership.created_at
    ) ORDER BY membership.household_id, membership.created_at, membership.id), '[]'::jsonb)
    INTO applicant_memberships
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = current_invitation.claimant_user_id
     AND membership.ended_at IS NULL;

  RETURN jsonb_build_object(
    'staleFacts', false,
    'actorActive', actor_active,
    'applicantActive', applicant_active,
    'administratorMembership', administrator,
    'applicantMemberships', applicant_memberships,
    'invitation', jsonb_build_object(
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
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_admission_decision_from_core(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

-- CAS write capability: Core has already validated lifecycle and authorization.
-- The SQL checks retain row integrity and repeat security-sensitive actor facts.
CREATE OR REPLACE FUNCTION public.persist_household_admission_decision_from_core(
  p_actor_user_id uuid, p_invitation_id uuid, p_expected_state text,
  p_next_state text, p_decided_at timestamptz, p_decided_by_user_id uuid,
  p_created_membership_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF p_expected_state IS DISTINCT FROM 'claimed'
     OR p_next_state IS NULL OR p_next_state NOT IN ('approved', 'rejected')
     OR p_decided_at IS NULL
     OR p_decided_by_user_id IS DISTINCT FROM p_actor_user_id
     OR (p_next_state = 'approved' AND p_created_membership_id IS NULL)
     OR (p_next_state = 'rejected' AND p_created_membership_id IS NOT NULL) THEN
    RETURN false;
  END IF;
  UPDATE public.household_invitation AS invitation
     SET state = p_next_state, decided_at = p_decided_at,
         decided_by_user_id = p_decided_by_user_id
   WHERE invitation.id = p_invitation_id
     AND invitation.state = p_expected_state
     AND invitation.claimant_user_id IS NOT NULL
     AND invitation.claimed_at + interval '7 days' > p_decided_at
     AND public.lock_active_application_user(p_actor_user_id)
     AND public.lock_active_application_user(invitation.claimant_user_id)
     AND (p_next_state <> 'approved' OR EXISTS (
       SELECT 1 FROM public.household_membership AS admitted_membership
        WHERE admitted_membership.id = p_created_membership_id
          AND admitted_membership.household_id = invitation.household_id
          AND admitted_membership.application_user_id = invitation.claimant_user_id
          AND admitted_membership.role = 'member'
          AND admitted_membership.ended_at IS NULL
          AND admitted_membership.created_at = p_decided_at
     ))
     AND EXISTS (
       SELECT 1 FROM public.household_membership AS membership
        WHERE membership.household_id = invitation.household_id
          AND membership.application_user_id = p_actor_user_id
          AND membership.role = 'administrator'
          AND membership.ended_at IS NULL
     );
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_admission_decision_from_core(uuid, uuid, text, text, timestamptz, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

-- Retained legacy Worker capability: reject NULL explicitly instead of falling through to approval.
CREATE OR REPLACE FUNCTION public.decide_household_admission(
  p_application_user_id uuid, p_invitation_id uuid, p_decision text, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_invitation record;
DECLARE first_user_id uuid;
DECLARE second_user_id uuid;
DECLARE membership_count integer;
DECLARE selected_count integer;
BEGIN
  SELECT invitation.* INTO target_invitation FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id;
  IF NOT FOUND OR target_invitation.claimant_user_id IS NULL THEN RETURN 'not-authorized'; END IF;
  first_user_id := least(p_application_user_id, target_invitation.claimant_user_id);
  second_user_id := greatest(p_application_user_id, target_invitation.claimant_user_id);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(first_user_id::text, 4815162342));
  IF second_user_id <> first_user_id THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(second_user_id::text, 4815162342));
  END IF;
  IF NOT public.lock_active_application_user(p_application_user_id) THEN RETURN 'account-inactive'; END IF;
  IF NOT public.lock_active_application_user(target_invitation.claimant_user_id) THEN RETURN 'requester-inactive'; END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = target_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM membership.id FROM public.household_membership AS membership
   WHERE membership.household_id = target_invitation.household_id
     AND membership.ended_at IS NULL
     AND (membership.application_user_id = p_application_user_id
       OR membership.application_user_id = target_invitation.claimant_user_id)
   ORDER BY membership.application_user_id, membership.household_id,
            membership.created_at, membership.id FOR UPDATE;
  PERFORM membership.household_id FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = target_invitation.household_id
     AND membership.role = 'administrator' AND membership.ended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  SELECT invitation.* INTO target_invitation FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id FOR UPDATE;
  IF target_invitation.state IN ('approved', 'rejected') THEN
    IF target_invitation.state = p_decision THEN RETURN target_invitation.state; END IF;
    RETURN 'terminal';
  END IF;
  IF target_invitation.state <> 'claimed' THEN RETURN 'not-pending'; END IF;
  IF target_invitation.claimed_at + interval '7 days' <= p_now THEN RETURN 'expired'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN RETURN 'invalid-decision'; END IF;
  IF p_decision = 'rejected' THEN
    UPDATE public.household_invitation AS invitation
       SET state = 'rejected', decided_at = p_now, decided_by_user_id = p_application_user_id
     WHERE invitation.id = p_invitation_id;
    RETURN 'rejected';
  END IF;
  SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE membership.is_selected)
    INTO membership_count, selected_count
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = target_invitation.claimant_user_id
     AND membership.ended_at IS NULL;
  IF selected_count > 1 OR (membership_count > 0 AND selected_count <> 1) THEN RETURN 'selection-conflict'; END IF;
  IF EXISTS (SELECT 1 FROM public.household_membership AS membership
              WHERE membership.application_user_id = target_invitation.claimant_user_id
                AND membership.household_id = target_invitation.household_id
                AND membership.ended_at IS NULL) THEN RETURN 'membership-conflict'; END IF;
  INSERT INTO public.household_membership (
    household_id, application_user_id, role, creation_request_key, is_selected
  ) VALUES (
    target_invitation.household_id, target_invitation.claimant_user_id,
    'member', NULL, membership_count = 0
  );
  UPDATE public.household_invitation AS invitation
     SET state = 'approved', decided_at = p_now, decided_by_user_id = p_application_user_id
   WHERE invitation.id = p_invitation_id;
  RETURN 'approved';
END;
$function$;
REVOKE ALL ON FUNCTION public.decide_household_admission(uuid, uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint

-- Keep all legacy Worker writers on the same Household-before-invitation row order.
CREATE OR REPLACE FUNCTION public.revoke_household_invitation(
  p_application_user_id uuid, p_invitation_id uuid, p_now timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE initial_invitation record;
DECLARE invitation record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_application_user_id::text, 4815162342));
  IF NOT public.lock_active_application_user(p_application_user_id) THEN RETURN 'account-inactive'; END IF;
  SELECT row.* INTO initial_invitation FROM public.household_invitation AS row WHERE row.id = p_invitation_id;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM target.id FROM public.household AS target WHERE target.id = initial_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM membership.household_id FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = initial_invitation.household_id
     AND membership.role = 'administrator' AND membership.ended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  SELECT row.* INTO invitation FROM public.household_invitation AS row
   WHERE row.id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  IF invitation.state <> 'issued' THEN
    IF invitation.state = 'revoked' THEN RETURN 'revoked'; END IF;
    IF invitation.state = 'claimed' THEN RETURN 'already-claimed'; END IF;
    RETURN 'terminal';
  END IF;
  IF invitation.expires_at <= p_now THEN RETURN 'expired'; END IF;
  UPDATE public.household_invitation AS row SET state = 'revoked' WHERE row.id = p_invitation_id;
  RETURN 'revoked';
END;
$function$;
REVOKE ALL ON FUNCTION public.revoke_household_invitation(uuid, uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.withdraw_admission_request(
  p_application_user_id uuid, p_invitation_id uuid, p_now timestamptz
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE initial_invitation record;
DECLARE target_invitation record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_application_user_id::text, 4815162342));
  IF NOT public.lock_active_application_user(p_application_user_id) THEN RETURN 'account-inactive'; END IF;
  SELECT row.* INTO initial_invitation FROM public.household_invitation AS row
   WHERE row.claimant_user_id = p_application_user_id AND row.id = p_invitation_id;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM target.id FROM public.household AS target WHERE target.id = initial_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  SELECT row.* INTO target_invitation FROM public.household_invitation AS row
   WHERE row.claimant_user_id = p_application_user_id AND row.id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  IF target_invitation.state = 'withdrawn' THEN RETURN 'withdrawn'; END IF;
  IF target_invitation.state <> 'claimed' THEN RETURN 'not-pending'; END IF;
  IF target_invitation.claimed_at + interval '7 days' <= p_now THEN RETURN 'expired'; END IF;
  UPDATE public.household_invitation AS row SET state = 'withdrawn' WHERE row.id = target_invitation.id;
  RETURN 'withdrawn';
END;
$function$;
REVOKE ALL ON FUNCTION public.withdraw_admission_request(uuid, uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.claim_household_invitation(
  p_application_user_id uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid, issuer_user_id uuid,
               claimant_user_id uuid, state text, issued_at timestamptz, expires_at timestamptz,
               claimed_at timestamptz, decided_at timestamptz, decided_by_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE initial_invitation record;
DECLARE target_invitation record;
DECLARE recent_attempts integer;
DECLARE membership_count integer;
DECLARE selected_count integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_application_user_id::text, 4815162342));
  IF NOT public.lock_active_application_user(p_application_user_id) THEN outcome := 'unavailable'; RETURN NEXT; RETURN; END IF;
  SELECT invitation.* INTO initial_invitation FROM public.household_invitation AS invitation
   WHERE invitation.secret_digest = p_secret_digest;
  IF FOUND AND initial_invitation.state = 'issued' AND initial_invitation.expires_at > p_now THEN
    PERFORM target.id FROM public.household AS target WHERE target.id = initial_invitation.household_id FOR UPDATE;
    IF FOUND THEN
      PERFORM membership.id FROM public.household_membership AS membership
       WHERE membership.application_user_id = p_application_user_id AND membership.ended_at IS NULL
       ORDER BY membership.household_id, membership.created_at, membership.id FOR UPDATE;
      SELECT pg_catalog.count(*), pg_catalog.count(*) FILTER (WHERE membership.is_selected)
        INTO membership_count, selected_count FROM public.household_membership AS membership
       WHERE membership.application_user_id = p_application_user_id AND membership.ended_at IS NULL;
      IF selected_count > 1 OR (membership_count > 0 AND selected_count <> 1) THEN
        outcome := 'selection-conflict'; RETURN NEXT; RETURN;
      END IF;
      IF EXISTS (SELECT 1 FROM public.household_membership AS membership
                  WHERE membership.application_user_id = p_application_user_id
                    AND membership.household_id = initial_invitation.household_id
                    AND membership.ended_at IS NULL) THEN
        outcome := 'not-eligible'; RETURN NEXT; RETURN;
      END IF;
      SELECT invitation.* INTO target_invitation FROM public.household_invitation AS invitation
       WHERE invitation.id = initial_invitation.id FOR UPDATE;
      IF target_invitation.state = 'issued' AND target_invitation.expires_at > p_now THEN
        UPDATE public.household_invitation AS invitation
           SET state = 'claimed', claimant_user_id = p_application_user_id, claimed_at = p_now
         WHERE invitation.id = target_invitation.id;
        outcome := 'claimed'; invitation_id := target_invitation.id;
        household_id := target_invitation.household_id; issuer_user_id := target_invitation.issuer_user_id;
        claimant_user_id := p_application_user_id; state := 'claimed'; issued_at := target_invitation.issued_at;
        expires_at := target_invitation.expires_at; claimed_at := p_now;
        decided_at := NULL; decided_by_user_id := NULL; RETURN NEXT; RETURN;
      END IF;
    END IF;
  END IF;
  DELETE FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_application_user_id AND attempt.attempted_at <= p_now - interval '15 minutes';
  SELECT pg_catalog.count(*) INTO recent_attempts FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_application_user_id AND attempt.attempted_at > p_now - interval '15 minutes';
  IF recent_attempts >= 5 THEN outcome := 'rate-limited'; RETURN NEXT; RETURN; END IF;
  INSERT INTO public.household_claim_attempt (application_user_id, attempted_at) VALUES (p_application_user_id, p_now);
  outcome := 'unavailable'; RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_household_invitation(uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.issue_household_invitation(
  p_application_user_id uuid, p_household_id uuid, p_invitation_id uuid,
  p_issue_request_key uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid,
               issued_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE previous record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_application_user_id::text, 4815162342));
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive'; RETURN NEXT; RETURN;
  END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN outcome := 'not-authorized'; RETURN NEXT; RETURN; END IF;
  PERFORM membership.household_id FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = p_household_id AND membership.is_selected
     AND membership.role = 'administrator' AND membership.ended_at IS NULL FOR SHARE;
  IF NOT FOUND THEN outcome := 'not-authorized'; RETURN NEXT; RETURN; END IF;
  SELECT invitation.* INTO previous FROM public.household_invitation AS invitation
   WHERE invitation.issuer_user_id = p_application_user_id
     AND invitation.issue_request_key = p_issue_request_key;
  IF FOUND THEN
    IF previous.household_id <> p_household_id THEN outcome := 'conflict'; RETURN NEXT; RETURN; END IF;
    outcome := 'replayed'; invitation_id := previous.id; household_id := previous.household_id;
    issued_at := previous.issued_at; expires_at := previous.expires_at; RETURN NEXT; RETURN;
  END IF;
  INSERT INTO public.household_invitation (
    id, household_id, issuer_user_id, issue_request_key, secret_digest, state, issued_at, expires_at
  ) VALUES (
    p_invitation_id, p_household_id, p_application_user_id, p_issue_request_key,
    p_secret_digest, 'issued', p_now, p_now + interval '48 hours'
  );
  outcome := 'issued'; invitation_id := p_invitation_id; household_id := p_household_id;
  issued_at := p_now; expires_at := p_now + interval '48 hours'; RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public.issue_household_invitation(uuid, uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.lock_household_invitation_issue_facts_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_issue_request_key uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE actor_active boolean;
DECLARE administrator jsonb;
DECLARE replay jsonb;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_user_id::text, 4815162342));
  actor_active := public.lock_active_application_user(p_actor_user_id);
  IF NOT actor_active THEN
    RETURN jsonb_build_object('actorActive', false, 'administratorMembership', NULL, 'replay', NULL);
  END IF;
  PERFORM household.id FROM public.household AS household
   WHERE household.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('actorActive', true, 'administratorMembership', NULL, 'replay', NULL);
  END IF;
  SELECT jsonb_build_object(
      'id', membership.id, 'householdId', membership.household_id,
      'applicationUserId', membership.application_user_id, 'role', membership.role,
      'roleVersion', membership.role_version, 'selected', membership.is_selected,
      'createdAt', membership.created_at
    ) INTO administrator
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id = p_actor_user_id
     AND membership.role = 'administrator' AND membership.is_selected
     AND membership.ended_at IS NULL FOR SHARE;
  SELECT jsonb_build_object(
      'id', invitation.id, 'householdId', invitation.household_id,
      'issuerId', invitation.issuer_user_id, 'claimantId', invitation.claimant_user_id,
      'secretDigest', invitation.secret_digest, 'state', invitation.state,
      'issuedAt', invitation.issued_at, 'expiresAt', invitation.expires_at,
      'claimedAt', invitation.claimed_at, 'decidedAt', invitation.decided_at,
      'decidedBy', invitation.decided_by_user_id
    ) INTO replay
    FROM public.household_invitation AS invitation
   WHERE invitation.issuer_user_id = p_actor_user_id
     AND invitation.issue_request_key = p_issue_request_key;
  RETURN jsonb_build_object(
    'staleFacts', false,
    'actorActive', actor_active,
    'administratorMembership', administrator,
    'replay', replay
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_invitation_issue_facts_from_core(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.persist_household_invitation_issue_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_invitation_id uuid,
  p_issue_request_key uuid, p_secret_digest text, p_issued_at timestamptz,
  p_expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF p_secret_digest !~ '^[0-9a-f]{64}$'
     OR p_expires_at <> p_issued_at + interval '48 hours' THEN RETURN false; END IF;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.household_membership AS membership
     WHERE membership.household_id = p_household_id
       AND membership.application_user_id = p_actor_user_id
       AND membership.role = 'administrator' AND membership.is_selected
       AND membership.ended_at IS NULL
  ) THEN RETURN false; END IF;
  INSERT INTO public.household_invitation (
    id, household_id, issuer_user_id, issue_request_key, secret_digest,
    state, issued_at, expires_at
  ) VALUES (
    p_invitation_id, p_household_id, p_actor_user_id, p_issue_request_key,
    p_secret_digest, 'issued', p_issued_at, p_expires_at
  );
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  RETURN false;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_invitation_issue_from_core(uuid, uuid, uuid, uuid, text, timestamptz, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.lock_household_invitation_claim_facts_from_core(
  p_actor_user_id uuid, p_secret_digest text, p_now timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE actor_active boolean;
DECLARE initial_invitation record;
DECLARE current_invitation record;
DECLARE memberships jsonb := '[]'::jsonb;
DECLARE recent_failed_claims integer := 0;
DECLARE invitation_found boolean := false;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_user_id::text, 4815162342));
  actor_active := public.lock_active_application_user(p_actor_user_id);
  IF NOT actor_active THEN
    RETURN jsonb_build_object('actorActive', false, 'invitation', NULL,
      'applicantMemberships', '[]'::jsonb, 'recentFailedClaims', 0);
  END IF;
  SELECT invitation.* INTO initial_invitation FROM public.household_invitation AS invitation
   WHERE invitation.secret_digest = p_secret_digest;
  IF FOUND THEN
    PERFORM household.id FROM public.household AS household
     WHERE household.id = initial_invitation.household_id FOR UPDATE;
    PERFORM membership.id FROM public.household_membership AS membership
     WHERE membership.application_user_id = p_actor_user_id AND membership.ended_at IS NULL
     ORDER BY membership.household_id, membership.created_at, membership.id FOR UPDATE;
    SELECT invitation.* INTO current_invitation FROM public.household_invitation AS invitation
     WHERE invitation.id = initial_invitation.id FOR UPDATE;
    invitation_found := FOUND;
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', membership.id, 'householdId', membership.household_id,
        'applicationUserId', membership.application_user_id, 'role', membership.role,
        'roleVersion', membership.role_version, 'selected', membership.is_selected,
        'createdAt', membership.created_at
      ) ORDER BY membership.household_id, membership.created_at, membership.id), '[]'::jsonb)
      INTO memberships FROM public.household_membership AS membership
     WHERE membership.application_user_id = p_actor_user_id AND membership.ended_at IS NULL;
  END IF;
  DELETE FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_actor_user_id
     AND attempt.attempted_at <= p_now - interval '15 minutes';
  SELECT count(*) INTO recent_failed_claims FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_actor_user_id
     AND attempt.attempted_at > p_now - interval '15 minutes';
  RETURN jsonb_build_object(
    'actorActive', actor_active,
    'invitation', CASE WHEN NOT invitation_found THEN NULL ELSE jsonb_build_object(
      'id', current_invitation.id, 'householdId', current_invitation.household_id,
      'issuerId', current_invitation.issuer_user_id, 'claimantId', current_invitation.claimant_user_id,
      'secretDigest', current_invitation.secret_digest, 'state', current_invitation.state,
      'issuedAt', current_invitation.issued_at, 'expiresAt', current_invitation.expires_at,
      'claimedAt', current_invitation.claimed_at, 'decidedAt', current_invitation.decided_at,
      'decidedBy', current_invitation.decided_by_user_id) END,
    'applicantMemberships', memberships,
    'recentFailedClaims', recent_failed_claims
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_invitation_claim_facts_from_core(uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_household_invitation_claim_failure_from_core(
  p_actor_user_id uuid, p_attempted_at timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE collision_safe_attempt_at timestamptz;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text, 4815162342)
  );
  IF public.lock_active_application_user(p_actor_user_id) THEN
    SELECT greatest(
      p_attempted_at,
      coalesce(max(attempt.attempted_at) + interval '1 microsecond', p_attempted_at)
    ) INTO collision_safe_attempt_at
      FROM public.household_claim_attempt AS attempt
     WHERE attempt.application_user_id = p_actor_user_id;
    INSERT INTO public.household_claim_attempt(application_user_id, attempted_at)
    VALUES (p_actor_user_id, collision_safe_attempt_at);
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_household_invitation_claim_failure_from_core(uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.persist_household_invitation_transition_from_core(
  p_actor_user_id uuid, p_invitation_id uuid, p_expected_state text,
  p_next_state text, p_claimant_user_id uuid, p_transition_at timestamptz,
  p_decided_by_user_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_household_id uuid;
BEGIN
  IF p_transition_at IS NULL OR p_expected_state IS NULL OR p_next_state IS NULL OR
     (p_expected_state = 'issued' AND p_next_state NOT IN ('claimed', 'revoked')) OR
     (p_expected_state = 'claimed' AND p_next_state <> 'withdrawn') OR
     p_expected_state NOT IN ('issued', 'claimed') THEN RETURN false; END IF;
  SELECT invitation.household_id INTO target_household_id
    FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id;
  IF NOT FOUND OR NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  IF p_next_state = 'claimed' AND p_claimant_user_id <> p_actor_user_id THEN RETURN false; END IF;
  IF p_next_state = 'withdrawn' AND p_claimant_user_id <> p_actor_user_id THEN RETURN false; END IF;
  IF p_next_state = 'claimed' AND EXISTS (
    SELECT 1 FROM public.household_invitation AS invitation
     WHERE invitation.id = p_invitation_id AND invitation.expires_at <= p_transition_at
  ) THEN RETURN false; END IF;
  IF p_next_state = 'revoked' AND EXISTS (
    SELECT 1 FROM public.household_invitation AS invitation
     WHERE invitation.id = p_invitation_id AND invitation.expires_at <= p_transition_at
  ) THEN RETURN false; END IF;
  IF p_next_state = 'withdrawn' AND EXISTS (
    SELECT 1 FROM public.household_invitation AS invitation
     WHERE invitation.id = p_invitation_id
       AND invitation.claimed_at + interval '7 days' <= p_transition_at
  ) THEN RETURN false; END IF;
  IF p_next_state = 'revoked' AND NOT EXISTS (
    SELECT 1 FROM public.household_membership AS membership
     WHERE membership.household_id = target_household_id
       AND membership.application_user_id = p_actor_user_id
       AND membership.role = 'administrator' AND membership.ended_at IS NULL
  ) THEN RETURN false; END IF;
  UPDATE public.household_invitation AS invitation
     SET state = p_next_state,
         claimant_user_id = CASE WHEN p_next_state = 'claimed' THEN p_claimant_user_id
                                 WHEN p_next_state = 'withdrawn' THEN invitation.claimant_user_id
                                 ELSE NULL END,
         claimed_at = CASE WHEN p_next_state = 'claimed' THEN p_transition_at
                           ELSE invitation.claimed_at END,
         decided_at = NULL, decided_by_user_id = NULL
   WHERE invitation.id = p_invitation_id
     AND invitation.state = p_expected_state
     AND (p_next_state <> 'withdrawn'
       OR invitation.claimant_user_id = p_actor_user_id);
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_invitation_transition_from_core(uuid, uuid, text, text, uuid, timestamptz, uuid) FROM PUBLIC;
