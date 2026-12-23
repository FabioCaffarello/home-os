-- Custom SQL migration file, put your code below! --
CREATE OR REPLACE FUNCTION public.leave_household_membership(
  p_application_user_id uuid,
  p_household_id uuid,
  p_membership_id uuid,
  p_expected_role_version integer,
  p_now timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE membership_role_value text;
DECLARE membership_role_value_version integer;
DECLARE is_selected boolean;
DECLARE existing_end_reason text;
DECLARE existing_ended_by uuid;
DECLARE active_administrators integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_application_user_id::text, 4815162342)
  );
  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    RETURN 'account-inactive';
  END IF;
  PERFORM target.id FROM public.household AS target
   WHERE target.id = p_household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-member'; END IF;
  SELECT membership.role, membership.role_version, membership.is_selected,
         membership.end_reason, membership.ended_by_user_id
    INTO membership_role_value, membership_role_value_version, is_selected,
         existing_end_reason, existing_ended_by
    FROM public.household_membership AS membership
   WHERE membership.id = p_membership_id
     AND membership.household_id = p_household_id
     AND membership.application_user_id = p_application_user_id
   FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not-member'; END IF;
  IF existing_end_reason IS NOT NULL THEN
    IF existing_end_reason = 'voluntary-exit'
       AND existing_ended_by = p_application_user_id THEN
      RETURN 'already-left';
    END IF;
    RETURN 'not-member';
  END IF;
  IF NOT is_selected THEN RETURN 'not-selected'; END IF;
  IF membership_role_value_version <> p_expected_role_version THEN
    RETURN 'conflict';
  END IF;
  IF membership_role_value = 'administrator' THEN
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
     SET ended_at = p_now,
         ended_by_user_id = p_application_user_id,
         end_reason = 'voluntary-exit',
         is_selected = false
   WHERE membership.id = p_membership_id
     AND membership.ended_at IS NULL;
  RETURN 'left';
END;
$function$;

--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_household_membership(uuid, uuid, uuid, integer, timestamptz) FROM PUBLIC;
