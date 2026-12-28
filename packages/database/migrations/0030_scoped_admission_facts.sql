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
DECLARE denied jsonb := jsonb_build_object(
  'staleFacts', false, 'actorActive', false, 'applicantActive', false,
  'invitation', NULL, 'administratorMembership', NULL,
  'applicantMemberships', '[]'::jsonb
);
BEGIN
  SELECT invitation.* INTO initial_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id;
  IF NOT FOUND THEN
    actor_active := public.lock_active_application_user(p_actor_user_id);
    RETURN denied || jsonb_build_object('actorActive', actor_active);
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
  IF actor_active IS NOT TRUE THEN RETURN denied; END IF;
  denied := denied || jsonb_build_object('actorActive', true);
  IF initial_invitation.claimant_user_id IS NOT NULL THEN
    applicant_active := public.lock_active_application_user(initial_invitation.claimant_user_id);
  END IF;
  PERFORM household.id
    FROM public.household AS household
   WHERE household.id = initial_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN denied; END IF;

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
  IF NOT FOUND THEN RETURN denied; END IF;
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

  -- Withdrawal needs only the active claimant's own invitation. Administrators
  -- may decide or revoke even when another Household is selected.
  IF administrator IS NULL AND (
    current_invitation.claimant_user_id IS NULL
    OR current_invitation.claimant_user_id IS DISTINCT FROM p_actor_user_id
  ) THEN RETURN denied; END IF;
  IF current_invitation.claimant_user_id IS DISTINCT FROM initial_invitation.claimant_user_id THEN
    RETURN denied || jsonb_build_object('staleFacts', true);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', membership.id, 'householdId', membership.household_id,
      'applicationUserId', membership.application_user_id,
      'role', membership.role, 'roleVersion', membership.role_version,
      'selected', membership.is_selected, 'createdAt', membership.created_at
    ) ORDER BY membership.household_id, membership.created_at, membership.id), '[]'::jsonb)
    INTO applicant_memberships
    FROM public.household_membership AS membership
   WHERE administrator IS NOT NULL AND applicant_active
     AND current_invitation.state = 'claimed'
     AND membership.application_user_id = current_invitation.claimant_user_id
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
   WHERE administrator IS NOT NULL
     AND invitation.household_id = p_household_id
     AND invitation.issuer_user_id = p_actor_user_id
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
