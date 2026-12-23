-- Custom SQL migration file, put your code below! --
CREATE FUNCTION public.select_my_household(
  p_application_user_id uuid,
  p_household_id uuid
)
RETURNS TABLE (outcome text, household_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_exists boolean;
DECLARE target_selected boolean;
DECLARE selected_count integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;

  PERFORM membership.household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND (membership.household_id = p_household_id OR membership.is_selected)
   ORDER BY membership.household_id
   FOR UPDATE;

  SELECT membership.is_selected INTO target_selected
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = p_household_id;
  target_exists := FOUND;
  IF NOT target_exists THEN
    outcome := 'not-member'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;

  PERFORM target.id
    FROM public.household AS target
   WHERE target.id = p_household_id
   FOR SHARE;
  IF NOT FOUND THEN
    outcome := 'not-member'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;

  SELECT pg_catalog.count(*) FILTER (WHERE membership.is_selected)
    INTO selected_count
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id;
  IF selected_count > 1 THEN
    outcome := 'conflict'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  IF target_selected THEN
    outcome := 'unchanged'; household_id := p_household_id; RETURN NEXT; RETURN;
  END IF;

  UPDATE public.household_membership AS membership
     SET is_selected = false
   WHERE membership.application_user_id = p_application_user_id
     AND membership.is_selected;
  UPDATE public.household_membership AS membership
     SET is_selected = true
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = p_household_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household selection target disappeared';
  END IF;
  outcome := 'selected'; household_id := p_household_id; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.select_my_household(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
DROP FUNCTION public.issue_household_invitation(uuid, uuid, uuid, text, timestamptz);
--> statement-breakpoint
CREATE FUNCTION public.issue_household_invitation(
  p_application_user_id uuid, p_household_id uuid, p_invitation_id uuid,
  p_issue_request_key uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid,
               issued_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE previous record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive'; RETURN NEXT; RETURN;
  END IF;
  PERFORM membership.household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = p_household_id
     AND membership.is_selected
     AND membership.role = 'administrator'
   FOR SHARE;
  IF NOT FOUND THEN outcome := 'not-authorized'; RETURN NEXT; RETURN; END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = p_household_id FOR SHARE;
  IF NOT FOUND THEN outcome := 'not-authorized'; RETURN NEXT; RETURN; END IF;

  SELECT invitation.* INTO previous
    FROM public.household_invitation AS invitation
   WHERE invitation.issuer_user_id = p_application_user_id
     AND invitation.issue_request_key = p_issue_request_key;
  IF FOUND THEN
    IF previous.household_id <> p_household_id THEN
      outcome := 'conflict'; RETURN NEXT; RETURN;
    END IF;
    outcome := 'replayed'; invitation_id := previous.id;
    household_id := previous.household_id; issued_at := previous.issued_at;
    expires_at := previous.expires_at; RETURN NEXT; RETURN;
  END IF;
  INSERT INTO public.household_invitation (
    id, household_id, issuer_user_id, issue_request_key, secret_digest,
    state, issued_at, expires_at
  ) VALUES (
    p_invitation_id, p_household_id, p_application_user_id, p_issue_request_key,
    p_secret_digest, 'issued', p_now, p_now + interval '48 hours'
  );
  outcome := 'issued'; invitation_id := p_invitation_id;
  household_id := p_household_id; issued_at := p_now;
  expires_at := p_now + interval '48 hours'; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.issue_household_invitation(uuid, uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claim_household_invitation(
  p_application_user_id uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid, issuer_user_id uuid,
               claimant_user_id uuid, state text, issued_at timestamptz, expires_at timestamptz,
               claimed_at timestamptz, decided_at timestamptz, decided_by_user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_invitation record;
DECLARE recent_attempts integer;
DECLARE membership_count integer;
DECLARE selected_count integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'unavailable'; RETURN NEXT; RETURN;
  END IF;
  SELECT pg_catalog.count(*),
         pg_catalog.count(*) FILTER (WHERE membership.is_selected)
    INTO membership_count, selected_count
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id;
  IF selected_count > 1 OR (membership_count > 0 AND selected_count <> 1) THEN
    outcome := 'selection-conflict'; RETURN NEXT; RETURN;
  END IF;

  SELECT invitation.* INTO target_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.secret_digest = p_secret_digest FOR UPDATE;
  IF FOUND AND target_invitation.state = 'issued'
     AND target_invitation.expires_at > p_now THEN
    IF EXISTS (
      SELECT 1 FROM public.household_membership AS membership
       WHERE membership.application_user_id = p_application_user_id
         AND membership.household_id = target_invitation.household_id
    ) THEN
      outcome := 'not-eligible'; RETURN NEXT; RETURN;
    END IF;
    PERFORM target.id FROM public.household AS target
     WHERE target.id = target_invitation.household_id FOR SHARE;
    IF FOUND THEN
      UPDATE public.household_invitation AS invitation
         SET state = 'claimed', claimant_user_id = p_application_user_id,
             claimed_at = p_now
       WHERE invitation.id = target_invitation.id;
      outcome := 'claimed'; invitation_id := target_invitation.id;
      household_id := target_invitation.household_id;
      issuer_user_id := target_invitation.issuer_user_id;
      claimant_user_id := p_application_user_id; state := 'claimed';
      issued_at := target_invitation.issued_at; expires_at := target_invitation.expires_at;
      claimed_at := p_now; decided_at := NULL; decided_by_user_id := NULL;
      RETURN NEXT; RETURN;
    END IF;
  END IF;
  DELETE FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_application_user_id
     AND attempt.attempted_at <= p_now - interval '15 minutes';
  SELECT pg_catalog.count(*) INTO recent_attempts
    FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_application_user_id
     AND attempt.attempted_at > p_now - interval '15 minutes';
  IF recent_attempts >= 5 THEN outcome := 'rate-limited'; RETURN NEXT; RETURN; END IF;
  INSERT INTO public.household_claim_attempt (application_user_id, attempted_at)
  VALUES (p_application_user_id, p_now);
  outcome := 'unavailable'; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.claim_household_invitation(uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.decide_household_admission(
  p_application_user_id uuid, p_invitation_id uuid, p_decision text, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_invitation record;
DECLARE first_user_id uuid;
DECLARE second_user_id uuid;
DECLARE membership_count integer;
DECLARE selected_count integer;
BEGIN
  SELECT invitation.* INTO target_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id;
  IF NOT FOUND OR target_invitation.claimant_user_id IS NULL THEN
    RETURN 'not-authorized';
  END IF;
  first_user_id := least(p_application_user_id, target_invitation.claimant_user_id);
  second_user_id := greatest(p_application_user_id, target_invitation.claimant_user_id);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(first_user_id::text, 4815162342)
  );
  IF second_user_id <> first_user_id THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(second_user_id::text, 4815162342)
    );
  END IF;
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    RETURN 'account-inactive';
  END IF;
  PERFORM membership.household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = target_invitation.household_id
     AND membership.role = 'administrator' FOR SHARE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = target_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  IF NOT public.lock_active_application_user(target_invitation.claimant_user_id) THEN
    RETURN 'requester-inactive';
  END IF;
  SELECT invitation.* INTO target_invitation
    FROM public.household_invitation AS invitation
   WHERE invitation.id = p_invitation_id FOR UPDATE;
  IF target_invitation.state IN ('approved', 'rejected') THEN
    IF target_invitation.state = p_decision THEN RETURN target_invitation.state; END IF;
    RETURN 'terminal';
  END IF;
  IF target_invitation.state <> 'claimed' THEN RETURN 'not-pending'; END IF;
  IF target_invitation.claimed_at + interval '7 days' <= p_now THEN RETURN 'expired'; END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN RETURN 'invalid-decision'; END IF;
  IF p_decision = 'rejected' THEN
    UPDATE public.household_invitation AS invitation
       SET state = 'rejected', decided_at = p_now,
           decided_by_user_id = p_application_user_id
     WHERE invitation.id = p_invitation_id;
    RETURN 'rejected';
  END IF;

  SELECT pg_catalog.count(*),
         pg_catalog.count(*) FILTER (WHERE membership.is_selected)
    INTO membership_count, selected_count
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = target_invitation.claimant_user_id;
  IF selected_count > 1 OR (membership_count > 0 AND selected_count <> 1) THEN
    RETURN 'selection-conflict';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.household_membership AS membership
     WHERE membership.application_user_id = target_invitation.claimant_user_id
       AND membership.household_id = target_invitation.household_id
  ) THEN
    RETURN 'membership-conflict';
  END IF;
  INSERT INTO public.household_membership (
    household_id, application_user_id, role, creation_request_key, is_selected
  ) VALUES (
    target_invitation.household_id, target_invitation.claimant_user_id,
    'member', NULL, membership_count = 0
  );
  UPDATE public.household_invitation AS invitation
     SET state = 'approved', decided_at = p_now,
         decided_by_user_id = p_application_user_id
   WHERE invitation.id = p_invitation_id;
  RETURN 'approved';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.decide_household_admission(uuid, uuid, text, timestamptz) FROM PUBLIC;
