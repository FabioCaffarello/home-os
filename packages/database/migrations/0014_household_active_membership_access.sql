-- Custom SQL migration file, put your code below! --
CREATE OR REPLACE FUNCTION public.issue_household_invitation(
  p_application_user_id uuid, p_household_id uuid, p_invitation_id uuid,
  p_issue_request_key uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid,
               issued_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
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
     AND membership.is_selected AND membership.role = 'administrator'
     AND membership.ended_at IS NULL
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
CREATE OR REPLACE FUNCTION public.list_household_invitations(
  p_application_user_id uuid, p_now timestamptz
)
RETURNS TABLE (
  invitation_id uuid, household_id uuid, issuer_user_id uuid, claimant_user_id uuid,
  claimant_subject text, state text, issued_at timestamptz, expires_at timestamptz,
  claimed_at timestamptz, decided_at timestamptz, decided_by_user_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_household_id uuid;
BEGIN
  PERFORM 1 FROM public.application_user AS account
   WHERE account.id = p_application_user_id AND account.active FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT membership.household_id INTO target_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.is_selected AND membership.role = 'administrator'
     AND membership.ended_at IS NULL;
  IF target_household_id IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT invitation.id, invitation.household_id, invitation.issuer_user_id,
           invitation.claimant_user_id, claimant.identity_subject,
           CASE
             WHEN invitation.state = 'issued' AND invitation.expires_at <= p_now THEN 'expired'
             WHEN invitation.state = 'claimed' AND invitation.claimed_at + interval '7 days' <= p_now THEN 'expired'
             ELSE invitation.state
           END,
           invitation.issued_at, invitation.expires_at, invitation.claimed_at,
           invitation.decided_at, invitation.decided_by_user_id
      FROM public.household_invitation AS invitation
      LEFT JOIN public.application_user AS claimant
        ON claimant.id = invitation.claimant_user_id
     WHERE invitation.household_id = target_household_id
     ORDER BY invitation.issued_at DESC, invitation.id DESC;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.list_household_invitations(uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.revoke_household_invitation(
  p_application_user_id uuid, p_invitation_id uuid, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_household_id uuid;
DECLARE invitation record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    RETURN 'account-inactive';
  END IF;
  SELECT row.* INTO invitation FROM public.household_invitation AS row
   WHERE row.id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  SELECT membership.household_id INTO target_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = invitation.household_id
     AND membership.role = 'administrator'
     AND membership.ended_at IS NULL FOR SHARE;
  IF target_household_id IS NULL THEN RETURN 'not-authorized'; END IF;
  IF invitation.state <> 'issued' THEN
    IF invitation.state = 'revoked' THEN RETURN 'revoked'; END IF;
    IF invitation.state = 'claimed' THEN RETURN 'already-claimed'; END IF;
    RETURN 'terminal';
  END IF;
  IF invitation.expires_at <= p_now THEN RETURN 'expired'; END IF;
  UPDATE public.household_invitation AS row SET state = 'revoked'
   WHERE row.id = p_invitation_id;
  RETURN 'revoked';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.revoke_household_invitation(uuid, uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.select_my_household(
  p_application_user_id uuid, p_household_id uuid
)
RETURNS TABLE (outcome text, household_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_selected boolean;
DECLARE selected_count integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND (membership.household_id = p_household_id OR membership.is_selected)
     AND membership.ended_at IS NULL
   ORDER BY membership.household_id
   FOR UPDATE;
  SELECT membership.is_selected INTO target_selected
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = p_household_id
     AND membership.ended_at IS NULL;
  IF NOT FOUND THEN
    outcome := 'not-member'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = p_household_id FOR SHARE;
  IF NOT FOUND THEN
    outcome := 'not-member'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  SELECT pg_catalog.count(*) FILTER (WHERE membership.is_selected)
    INTO selected_count
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.ended_at IS NULL;
  IF selected_count > 1 THEN
    outcome := 'conflict'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  IF target_selected THEN
    outcome := 'unchanged'; household_id := p_household_id; RETURN NEXT; RETURN;
  END IF;
  UPDATE public.household_membership AS membership
     SET is_selected = false
   WHERE membership.application_user_id = p_application_user_id
     AND membership.is_selected AND membership.ended_at IS NULL;
  UPDATE public.household_membership AS membership
     SET is_selected = true
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = p_household_id
     AND membership.ended_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household selection target disappeared'; END IF;
  outcome := 'selected'; household_id := p_household_id; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.select_my_household(uuid, uuid) FROM PUBLIC;
