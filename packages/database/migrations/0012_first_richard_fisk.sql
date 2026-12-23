DROP INDEX "household_membership_selected_user_uidx";--> statement-breakpoint
ALTER TABLE "household_membership" DROP CONSTRAINT "household_membership_household_id_application_user_id_pk";--> statement-breakpoint
ALTER TABLE "household_membership" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "household_membership" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "household_membership" ADD COLUMN "ended_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "household_membership" ADD COLUMN "end_reason" text;--> statement-breakpoint
ALTER TABLE "household_membership" ADD CONSTRAINT "household_membership_ended_by_user_id_application_user_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "household_membership_active_household_user_uidx" ON "household_membership" USING btree ("household_id","application_user_id") WHERE "household_membership"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "household_membership_selected_user_uidx" ON "household_membership" USING btree ("application_user_id") WHERE "household_membership"."is_selected" and "household_membership"."ended_at" is null;--> statement-breakpoint
ALTER TABLE "household_membership" ADD CONSTRAINT "household_membership_end_state_check" CHECK (("household_membership"."ended_at" is null and "household_membership"."ended_by_user_id" is null and "household_membership"."end_reason" is null) or ("household_membership"."ended_at" is not null and "household_membership"."ended_by_user_id" is not null and "household_membership"."end_reason" in ('admin-removed', 'voluntary-exit')));--> statement-breakpoint
ALTER TABLE "household_membership" ADD CONSTRAINT "household_membership_ended_not_selected_check" CHECK ("household_membership"."ended_at" is null or not "household_membership"."is_selected");
--> statement-breakpoint
DROP FUNCTION public.change_household_member_role(uuid, uuid, uuid, text, integer, integer);
--> statement-breakpoint
CREATE FUNCTION public.change_household_member_role(
  p_actor_user_id uuid,
  p_household_id uuid,
  p_target_user_id uuid,
  p_membership_id uuid,
  p_role text,
  p_expected_role_version integer,
  p_expected_actor_role_version integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  first_user_id uuid;
  second_user_id uuid;
  current_target_role text;
  current_role_version integer;
  actor_role text;
  actor_role_version integer;
  actor_selected boolean;
  active_administrators integer;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('administrator', 'member') THEN
    RETURN 'invalid-role';
  END IF;
  first_user_id := least(p_actor_user_id, p_target_user_id);
  second_user_id := greatest(p_actor_user_id, p_target_user_id);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(first_user_id::text, 4815162342)
  );
  IF second_user_id <> first_user_id THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(second_user_id::text, 4815162342)
    );
  END IF;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN
    RETURN 'account-inactive';
  END IF;
  IF p_target_user_id <> p_actor_user_id
     AND NOT public.lock_active_application_user(p_target_user_id) THEN
    RETURN 'not-authorized';
  END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id IN (p_actor_user_id, p_target_user_id)
     AND membership.ended_at IS NULL
   ORDER BY membership.application_user_id
   FOR UPDATE;
  SELECT actor_membership.role, actor_membership.is_selected,
         actor_membership.role_version
    INTO actor_role, actor_selected, actor_role_version
    FROM public.household_membership AS actor_membership
   WHERE actor_membership.household_id = p_household_id
     AND actor_membership.application_user_id = p_actor_user_id
     AND actor_membership.ended_at IS NULL;
  IF NOT FOUND OR actor_role <> 'administrator' THEN
    RETURN 'not-authorized';
  END IF;
  IF NOT actor_selected THEN RETURN 'not-selected'; END IF;
  IF actor_role_version <> p_expected_actor_role_version THEN
    RETURN 'conflict';
  END IF;
  SELECT target_membership.role, target_membership.role_version
    INTO current_target_role, current_role_version
    FROM public.household_membership AS target_membership
   WHERE target_membership.id = p_membership_id
     AND target_membership.household_id = p_household_id
     AND target_membership.application_user_id = p_target_user_id
     AND target_membership.ended_at IS NULL;
  IF NOT FOUND THEN RETURN 'target-not-member'; END IF;
  IF current_target_role = p_role THEN
    IF current_role_version = p_expected_role_version
       OR current_role_version = p_expected_role_version + 1 THEN
      RETURN 'unchanged';
    END IF;
    RETURN 'conflict';
  END IF;
  IF current_role_version <> p_expected_role_version THEN
    RETURN 'conflict';
  END IF;
  IF current_target_role = 'administrator' AND p_role = 'member' THEN
    SELECT pg_catalog.count(*)::integer INTO active_administrators
      FROM public.household_membership AS membership
      JOIN public.application_user AS account
        ON account.id = membership.application_user_id
     WHERE membership.household_id = p_household_id
       AND membership.role = 'administrator'
       AND membership.ended_at IS NULL AND account.active;
    IF active_administrators <= 1 THEN
      RETURN 'last-active-administrator';
    END IF;
  END IF;
  UPDATE public.household_membership AS membership
     SET role = p_role, role_version = membership.role_version + 1
   WHERE membership.id = p_membership_id
     AND membership.ended_at IS NULL;
  RETURN 'changed';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.change_household_member_role(uuid, uuid, uuid, uuid, text, integer, integer)
  FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.remove_household_member(
  p_actor_user_id uuid,
  p_household_id uuid,
  p_target_user_id uuid,
  p_membership_id uuid,
  p_expected_actor_role_version integer,
  p_expected_target_role_version integer,
  p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  first_user_id uuid;
  second_user_id uuid;
  actor_role text;
  actor_selected boolean;
  actor_role_version integer;
  target_role text;
  target_role_version integer;
  target_active boolean;
  active_administrators integer;
  existing_end_reason text;
  existing_ended_by uuid;
BEGIN
  IF p_actor_user_id = p_target_user_id THEN RETURN 'invalid-target'; END IF;
  first_user_id := least(p_actor_user_id, p_target_user_id);
  second_user_id := greatest(p_actor_user_id, p_target_user_id);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(first_user_id::text, 4815162342)
  );
  IF second_user_id <> first_user_id THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(second_user_id::text, 4815162342)
    );
  END IF;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN
    RETURN 'account-inactive';
  END IF;
  SELECT account.active INTO target_active
    FROM public.application_user AS account
   WHERE account.id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'target-not-member'; END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-authorized'; END IF;
  SELECT membership.role, membership.is_selected, membership.role_version
    INTO actor_role, actor_selected, actor_role_version
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id = p_actor_user_id
     AND membership.ended_at IS NULL FOR UPDATE;
  IF NOT FOUND OR actor_role <> 'administrator' THEN
    RETURN 'not-authorized';
  END IF;
  IF NOT actor_selected THEN RETURN 'not-selected'; END IF;
  IF actor_role_version <> p_expected_actor_role_version THEN
    RETURN 'conflict';
  END IF;
  SELECT membership.role, membership.role_version,
         membership.end_reason, membership.ended_by_user_id
    INTO target_role, target_role_version, existing_end_reason, existing_ended_by
    FROM public.household_membership AS membership
   WHERE membership.id = p_membership_id
     AND membership.household_id = p_household_id
     AND membership.application_user_id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'target-not-member'; END IF;
  IF target_role_version <> p_expected_target_role_version THEN
    RETURN 'conflict';
  END IF;
  IF existing_end_reason IS NOT NULL THEN
    IF existing_end_reason = 'admin-removed'
       AND existing_ended_by = p_actor_user_id THEN RETURN 'already-removed'; END IF;
    RETURN 'target-not-member';
  END IF;
  IF target_role = 'administrator' AND target_active THEN
    SELECT pg_catalog.count(*)::integer INTO active_administrators
      FROM public.household_membership AS membership
      JOIN public.application_user AS account
        ON account.id = membership.application_user_id
     WHERE membership.household_id = p_household_id
       AND membership.role = 'administrator'
       AND membership.ended_at IS NULL AND account.active;
    IF active_administrators <= 1 THEN
      RETURN 'last-active-administrator';
    END IF;
  END IF;
  UPDATE public.household_membership AS membership
     SET ended_at = p_now, ended_by_user_id = p_actor_user_id,
         end_reason = 'admin-removed', is_selected = false
   WHERE membership.id = p_membership_id AND membership.ended_at IS NULL;
  RETURN 'removed';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.remove_household_member(uuid, uuid, uuid, uuid, integer, integer, timestamptz)
  FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claim_household_invitation(
  p_application_user_id uuid, p_secret_digest text, p_now timestamptz
)
RETURNS TABLE (outcome text, invitation_id uuid, household_id uuid, issuer_user_id uuid,
               claimant_user_id uuid, state text, issued_at timestamptz, expires_at timestamptz,
               claimed_at timestamptz, decided_at timestamptz, decided_by_user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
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
   WHERE membership.application_user_id = p_application_user_id
     AND membership.ended_at IS NULL;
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
         AND membership.ended_at IS NULL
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
CREATE OR REPLACE FUNCTION public.decide_household_admission(
  p_application_user_id uuid, p_invitation_id uuid, p_decision text, p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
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
     AND membership.role = 'administrator'
     AND membership.ended_at IS NULL FOR SHARE;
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
   WHERE membership.application_user_id = target_invitation.claimant_user_id
     AND membership.ended_at IS NULL;
  IF selected_count > 1 OR (membership_count > 0 AND selected_count <> 1) THEN
    RETURN 'selection-conflict';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.household_membership AS membership
     WHERE membership.application_user_id = target_invitation.claimant_user_id
       AND membership.household_id = target_invitation.household_id
       AND membership.ended_at IS NULL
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
