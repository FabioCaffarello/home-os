CREATE TABLE "household_claim_attempt" (
	"application_user_id" uuid NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "household_claim_attempt_application_user_id_attempted_at_pk" PRIMARY KEY("application_user_id","attempted_at")
);

--> statement-breakpoint
CREATE FUNCTION public.issue_household_invitation(
  p_application_user_id uuid, p_invitation_id uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, household_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_household_id uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  SELECT membership.household_id INTO target_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.is_selected AND membership.role = 'administrator'
   FOR SHARE;
  IF target_household_id IS NULL THEN
    outcome := 'not-authorized'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  PERFORM 1 FROM public.household AS target
   WHERE target.id = target_household_id FOR SHARE;
  IF NOT FOUND THEN
    outcome := 'not-authorized'; household_id := NULL; RETURN NEXT; RETURN;
  END IF;
  INSERT INTO public.household_invitation (
    id, household_id, issuer_user_id, secret_digest, state, issued_at, expires_at
  ) VALUES (
    p_invitation_id, target_household_id, p_application_user_id, p_secret_digest,
    'issued', p_now, p_now + interval '48 hours'
  );
  outcome := 'issued'; household_id := target_household_id; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
CREATE FUNCTION public.list_household_invitations(p_application_user_id uuid, p_now timestamptz)
RETURNS TABLE (
  invitation_id uuid, household_id uuid, issuer_user_id uuid, claimant_user_id uuid,
  claimant_subject text, state text, issued_at timestamptz, expires_at timestamptz,
  claimed_at timestamptz, decided_at timestamptz, decided_by_user_id uuid
)
LANGUAGE plpgsql SECURITY DEFINER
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
     AND membership.is_selected AND membership.role = 'administrator';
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
      LEFT JOIN public.application_user AS claimant ON claimant.id = invitation.claimant_user_id
     WHERE invitation.household_id = target_household_id
     ORDER BY invitation.issued_at DESC, invitation.id DESC;
END;
$function$;
--> statement-breakpoint
CREATE FUNCTION public.revoke_household_invitation(
  p_application_user_id uuid, p_invitation_id uuid, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_household_id uuid;
DECLARE invitation record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN RETURN 'account-inactive'; END IF;
  SELECT * INTO invitation FROM public.household_invitation AS row
   WHERE row.id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  SELECT membership.household_id INTO target_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = invitation.household_id
     AND membership.role = 'administrator' FOR SHARE;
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
CREATE FUNCTION public.claim_household_invitation(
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
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'unavailable'; RETURN NEXT; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.household_membership AS membership
              WHERE membership.application_user_id = p_application_user_id) THEN
    outcome := 'not-eligible'; RETURN NEXT; RETURN;
  END IF;
  SELECT * INTO target_invitation FROM public.household_invitation AS row
   WHERE row.secret_digest = p_secret_digest FOR UPDATE;
  IF FOUND AND target_invitation.state = 'issued' AND target_invitation.expires_at > p_now THEN
    PERFORM 1 FROM public.household AS target
     WHERE target.id = target_invitation.household_id FOR SHARE;
    IF FOUND THEN
      UPDATE public.household_invitation AS row
         SET state = 'claimed', claimant_user_id = p_application_user_id, claimed_at = p_now
       WHERE row.id = target_invitation.id;
      outcome := 'claimed';
      invitation_id := target_invitation.id;
      household_id := target_invitation.household_id;
      issuer_user_id := target_invitation.issuer_user_id;
      claimant_user_id := p_application_user_id;
      state := 'claimed'; issued_at := target_invitation.issued_at;
      expires_at := target_invitation.expires_at; claimed_at := p_now;
      decided_at := NULL; decided_by_user_id := NULL;
      RETURN NEXT; RETURN;
    END IF;
  END IF;
  DELETE FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_application_user_id
     AND attempt.attempted_at <= p_now - interval '15 minutes';
  SELECT count(*) INTO recent_attempts FROM public.household_claim_attempt AS attempt
   WHERE attempt.application_user_id = p_application_user_id
     AND attempt.attempted_at > p_now - interval '15 minutes';
  IF recent_attempts >= 5 THEN outcome := 'rate-limited'; RETURN NEXT; RETURN; END IF;
  INSERT INTO public.household_claim_attempt (application_user_id, attempted_at)
  VALUES (p_application_user_id, p_now);
  outcome := 'unavailable'; RETURN NEXT;
END;
$function$;
--> statement-breakpoint
CREATE FUNCTION public.get_my_admission_requests(p_application_user_id uuid, p_now timestamptz)
RETURNS TABLE (invitation_id uuid, state text, issued_at timestamptz, expires_at timestamptz,
               claimed_at timestamptz, request_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM 1 FROM public.application_user AS account
   WHERE account.id = p_application_user_id AND account.active;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
    SELECT invitation.id,
           CASE WHEN invitation.state = 'claimed'
                     AND invitation.claimed_at + interval '7 days' <= p_now
                THEN 'expired' ELSE invitation.state END,
           invitation.issued_at, invitation.expires_at, invitation.claimed_at,
           invitation.claimed_at + interval '7 days'
      FROM public.household_invitation AS invitation
     WHERE invitation.claimant_user_id = p_application_user_id
     ORDER BY coalesce(invitation.claimed_at, invitation.issued_at) DESC, invitation.id DESC;
END;
$function$;
--> statement-breakpoint
CREATE FUNCTION public.withdraw_admission_request(
  p_application_user_id uuid, p_invitation_id uuid, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_invitation record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN RETURN 'account-inactive'; END IF;
  SELECT * INTO target_invitation FROM public.household_invitation AS row
   WHERE row.claimant_user_id = p_application_user_id
     AND row.id = p_invitation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  IF target_invitation.state = 'withdrawn' THEN RETURN 'withdrawn'; END IF;
  IF target_invitation.state <> 'claimed' THEN
    IF target_invitation.state = 'claimed'
       AND target_invitation.claimed_at + interval '7 days' <= p_now THEN RETURN 'expired'; END IF;
    RETURN 'not-pending';
  END IF;
  IF target_invitation.claimed_at + interval '7 days' <= p_now THEN RETURN 'expired'; END IF;
  UPDATE public.household_invitation AS row SET state = 'withdrawn'
   WHERE row.id = target_invitation.id;
  RETURN 'withdrawn';
END;
$function$;
--> statement-breakpoint
CREATE FUNCTION public.decide_household_admission(
  p_application_user_id uuid, p_invitation_id uuid, p_decision text, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE target_invitation record;
DECLARE first_user_id uuid;
DECLARE second_user_id uuid;
DECLARE member_role text;
BEGIN
  SELECT row.* INTO target_invitation FROM public.household_invitation AS row
   WHERE row.id = p_invitation_id;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  IF target_invitation.claimant_user_id IS NULL THEN RETURN 'not-authorized'; END IF;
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
  IF NOT public.lock_active_application_user(p_application_user_id) THEN RETURN 'account-inactive'; END IF;
  PERFORM 1 FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id
     AND membership.household_id = target_invitation.household_id
     AND membership.role = 'administrator' FOR SHARE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM 1 FROM public.household AS target
   WHERE target.id = target_invitation.household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  IF NOT public.lock_active_application_user(target_invitation.claimant_user_id) THEN RETURN 'requester-inactive'; END IF;
  SELECT row.* INTO target_invitation FROM public.household_invitation AS row
   WHERE row.id = p_invitation_id FOR UPDATE;
  IF target_invitation.state IN ('approved', 'rejected') THEN
    IF target_invitation.state = p_decision THEN RETURN target_invitation.state; END IF;
    RETURN 'terminal';
  END IF;
  IF target_invitation.state <> 'claimed' THEN RETURN 'not-pending'; END IF;
  IF target_invitation.claimed_at + interval '7 days' <= p_now THEN RETURN 'expired'; END IF;
  IF EXISTS (SELECT 1 FROM public.household_membership AS membership
              WHERE membership.application_user_id = target_invitation.claimant_user_id) THEN
    RETURN 'membership-conflict';
  END IF;
  IF EXISTS (SELECT 1 FROM public.household_membership AS membership
              WHERE membership.application_user_id = target_invitation.claimant_user_id
                AND membership.is_selected) THEN
    RETURN 'selection-conflict';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN RETURN 'invalid-decision'; END IF;
  IF p_decision = 'approved' THEN
    INSERT INTO public.household_membership (
      household_id, application_user_id, role, creation_request_key, is_selected
    ) VALUES (
      target_invitation.household_id, target_invitation.claimant_user_id,
      'member', NULL, true
    );
  END IF;
  UPDATE public.household_invitation AS row
     SET state = p_decision, decided_at = p_now, decided_by_user_id = p_application_user_id
   WHERE row.id = p_invitation_id;
  RETURN p_decision;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.issue_household_invitation(uuid, uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_household_invitations(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_household_invitation(uuid, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_household_invitation(uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_admission_requests(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.withdraw_admission_request(uuid, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decide_household_admission(uuid, uuid, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE "household_invitation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"household_id" uuid NOT NULL,
	"issuer_user_id" uuid NOT NULL,
	"claimant_user_id" uuid,
	"secret_digest" text NOT NULL,
	"state" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	CONSTRAINT "household_invitation_secret_digest_unique" UNIQUE("secret_digest"),
	CONSTRAINT "household_invitation_state_check" CHECK ("household_invitation"."state" in ('issued', 'claimed', 'approved', 'rejected', 'revoked', 'withdrawn')),
	CONSTRAINT "household_invitation_dates_check" CHECK ("household_invitation"."expires_at" > "household_invitation"."issued_at" and ("household_invitation"."claimed_at" is null or "household_invitation"."claimed_at" >= "household_invitation"."issued_at") and ("household_invitation"."decided_at" is null or "household_invitation"."claimed_at" is not null)),
	CONSTRAINT "household_invitation_lifecycle_check" CHECK (("household_invitation"."state" = 'issued' and "household_invitation"."claimant_user_id" is null and "household_invitation"."claimed_at" is null and "household_invitation"."decided_at" is null and "household_invitation"."decided_by_user_id" is null) or ("household_invitation"."state" = 'claimed' and "household_invitation"."claimant_user_id" is not null and "household_invitation"."claimed_at" is not null and "household_invitation"."decided_at" is null and "household_invitation"."decided_by_user_id" is null) or ("household_invitation"."state" in ('approved', 'rejected') and "household_invitation"."claimant_user_id" is not null and "household_invitation"."claimed_at" is not null and "household_invitation"."decided_at" is not null and "household_invitation"."decided_by_user_id" is not null) or ("household_invitation"."state" = 'revoked' and "household_invitation"."claimant_user_id" is null and "household_invitation"."claimed_at" is null and "household_invitation"."decided_at" is null and "household_invitation"."decided_by_user_id" is null) or ("household_invitation"."state" = 'withdrawn' and "household_invitation"."claimant_user_id" is not null and "household_invitation"."claimed_at" is not null and "household_invitation"."decided_at" is null and "household_invitation"."decided_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "household_claim_attempt" ADD CONSTRAINT "household_claim_attempt_application_user_id_application_user_id_fk" FOREIGN KEY ("application_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_invitation" ADD CONSTRAINT "household_invitation_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_invitation" ADD CONSTRAINT "household_invitation_issuer_user_id_application_user_id_fk" FOREIGN KEY ("issuer_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_invitation" ADD CONSTRAINT "household_invitation_claimant_user_id_application_user_id_fk" FOREIGN KEY ("claimant_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_invitation" ADD CONSTRAINT "household_invitation_decided_by_user_id_application_user_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "household_claim_attempt_user_time_idx" ON "household_claim_attempt" USING btree ("application_user_id","attempted_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "household_invitation_household_state_idx" ON "household_invitation" USING btree ("household_id","state","issued_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "household_invitation_claimant_state_idx" ON "household_invitation" USING btree ("claimant_user_id","state");
