ALTER TABLE "household_claim_attempt" DROP CONSTRAINT "household_claim_attempt_application_user_id_attempted_at_pk";--> statement-breakpoint
ALTER TABLE "household_claim_attempt" ADD COLUMN "id" bigserial PRIMARY KEY NOT NULL;--> statement-breakpoint
ALTER TABLE "household_invitation" ADD COLUMN "issue_request_key" uuid NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "household_invitation_issuer_request_uidx" ON "household_invitation" USING btree ("issuer_user_id","issue_request_key");--> statement-breakpoint
DROP FUNCTION public.issue_household_invitation(uuid, uuid, text, timestamptz);--> statement-breakpoint
CREATE FUNCTION public.issue_household_invitation(
  p_application_user_id uuid, p_invitation_id uuid, p_issue_request_key uuid,
  p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid,
               issued_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_household_id uuid;
DECLARE previous record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive'; RETURN NEXT; RETURN;
  END IF;
  SELECT membership.household_id INTO target_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.is_selected AND membership.role = 'administrator'
   FOR SHARE;
  IF target_household_id IS NULL THEN
    outcome := 'not-authorized'; RETURN NEXT; RETURN;
  END IF;
  PERFORM 1 FROM public.household AS target
   WHERE target.id = target_household_id FOR SHARE;
  IF NOT FOUND THEN outcome := 'not-authorized'; RETURN NEXT; RETURN; END IF;
  SELECT row.* INTO previous FROM public.household_invitation AS row
   WHERE row.issuer_user_id = p_application_user_id
     AND row.issue_request_key = p_issue_request_key;
  IF FOUND THEN
    IF previous.household_id <> target_household_id THEN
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
    p_invitation_id, target_household_id, p_application_user_id,
    p_issue_request_key, p_secret_digest, 'issued', p_now, p_now + interval '48 hours'
  );
  outcome := 'issued'; invitation_id := p_invitation_id;
  household_id := target_household_id; issued_at := p_now;
  expires_at := p_now + interval '48 hours'; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.issue_household_invitation(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;
