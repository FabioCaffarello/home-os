CREATE FUNCTION public.change_household_member_role(
  p_actor_user_id uuid,
  p_household_id uuid,
  p_target_user_id uuid,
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

  PERFORM target.id
    FROM public.household AS target
   WHERE target.id = p_household_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not-authorized';
  END IF;

  PERFORM membership.application_user_id
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id IN (
       p_actor_user_id,
       p_target_user_id
     )
   ORDER BY membership.application_user_id
   FOR UPDATE;

  SELECT actor_membership.role, actor_membership.is_selected,
         actor_membership.role_version
    INTO actor_role, actor_selected, actor_role_version
    FROM public.household_membership AS actor_membership
   WHERE actor_membership.household_id = p_household_id
     AND actor_membership.application_user_id = p_actor_user_id;
  IF NOT FOUND OR actor_role <> 'administrator' THEN
    RETURN 'not-authorized';
  END IF;
  IF NOT actor_selected THEN
    RETURN 'not-selected';
  END IF;
  IF actor_role_version <> p_expected_actor_role_version THEN
    RETURN 'conflict';
  END IF;

  SELECT target_membership.role, target_membership.role_version
    INTO current_target_role, current_role_version
    FROM public.household_membership AS target_membership
   WHERE target_membership.household_id = p_household_id
     AND target_membership.application_user_id = p_target_user_id;
  IF NOT FOUND THEN
    RETURN 'target-not-member';
  END IF;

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
    SELECT pg_catalog.count(*)::integer
      INTO active_administrators
      FROM public.household_membership AS membership
      JOIN public.application_user AS account
        ON account.id = membership.application_user_id
     WHERE membership.household_id = p_household_id
       AND membership.role = 'administrator'
       AND account.active;
    IF active_administrators <= 1 THEN
      RETURN 'last-active-administrator';
    END IF;
  END IF;

  UPDATE public.household_membership AS membership
     SET role = p_role,
         role_version = membership.role_version + 1
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id = p_target_user_id;
  RETURN 'changed';
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.change_household_member_role(uuid, uuid, uuid, text, integer, integer)
  FROM PUBLIC;
