-- Custom SQL migration file, put your code below! --
-- Bound transactional fact locks to active periods plus the exact requested historical period.
-- Custom SQL migration file, put your code below! --
-- Transactional persistence primitives for Core-owned Household decisions.
-- Complete legacy workflows remain for the published Worker compatibility window.
CREATE FUNCTION public.lock_household_command_state(
  p_actor_user_id uuid, p_household_id uuid, p_target_user_id uuid,
  p_target_membership_id uuid, p_scope text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE first_user_id uuid;
DECLARE second_user_id uuid;
BEGIN
  IF p_actor_user_id IS NULL OR p_scope IS NULL
     OR p_scope NOT IN ('selection', 'profile', 'membership')
     OR (p_scope = 'selection' AND (p_household_id IS NOT NULL OR p_target_user_id IS NOT NULL OR p_target_membership_id IS NOT NULL))
     OR (p_scope = 'profile' AND (p_household_id IS NULL OR p_target_user_id IS NOT NULL OR p_target_membership_id IS NOT NULL))
     OR (p_scope = 'membership' AND (p_household_id IS NULL OR p_target_user_id IS NULL OR p_target_membership_id IS NULL)) THEN
    RAISE EXCEPTION 'Invalid Household command lock scope' USING ERRCODE = '22023';
  END IF;
  first_user_id := p_actor_user_id;
  second_user_id := p_target_user_id;
  IF second_user_id IS NOT NULL AND second_user_id < first_user_id THEN
    first_user_id := p_target_user_id; second_user_id := p_actor_user_id;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(first_user_id::text, 4815162342));
  IF second_user_id IS NOT NULL AND second_user_id <> first_user_id THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(second_user_id::text, 4815162342));
  END IF;
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  IF p_target_user_id IS NOT NULL THEN
    PERFORM account.id FROM public.application_user AS account WHERE account.id = p_target_user_id FOR UPDATE;
  END IF;
  IF p_scope = 'profile' THEN
    PERFORM membership.id FROM public.household_membership AS membership
     WHERE membership.household_id = p_household_id AND membership.application_user_id = p_actor_user_id
       AND membership.ended_at IS NULL FOR UPDATE;
  END IF;
  IF p_household_id IS NOT NULL THEN
    PERFORM household.id FROM public.household AS household WHERE household.id = p_household_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  IF p_scope = 'selection' THEN
    PERFORM membership.id FROM public.household_membership AS membership
     WHERE membership.application_user_id = p_actor_user_id AND membership.ended_at IS NULL
     ORDER BY membership.household_id, membership.id FOR UPDATE;
  ELSIF p_scope = 'membership' THEN
    -- Serialize all current household administrators and the exact requested historical period.
    PERFORM membership.id FROM public.household_membership AS membership
     WHERE membership.household_id = p_household_id
       AND (membership.ended_at IS NULL OR membership.id = p_target_membership_id)
     ORDER BY membership.application_user_id, membership.id FOR UPDATE;
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_command_state(uuid, uuid, uuid, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.persist_household_name_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_expected_name text, p_new_name text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NOT public.lock_household_command_state(p_actor_user_id, p_household_id, NULL, NULL, 'profile') THEN RETURN false; END IF;
  IF p_new_name IS NULL OR char_length(p_new_name) NOT BETWEEN 1 AND 80 OR p_new_name <> btrim(p_new_name) THEN
    RAISE EXCEPTION 'Invalid persisted Household name' USING ERRCODE = '22023';
  END IF;
  UPDATE public.household AS household SET name = p_new_name
   WHERE household.id = p_household_id AND household.name = p_expected_name
     AND EXISTS (SELECT 1 FROM public.household_membership AS membership
       WHERE membership.household_id = household.id AND membership.application_user_id = p_actor_user_id
         AND membership.role = 'administrator' AND membership.is_selected AND membership.ended_at IS NULL);
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_name_from_core(uuid, uuid, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.persist_household_selection_from_core(
  p_application_user_id uuid, p_household_id uuid, p_expected_selected_membership_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE current_selected_id uuid;
DECLARE selected_count integer;
BEGIN
  IF NOT public.lock_household_command_state(p_application_user_id, NULL, NULL, NULL, 'selection') THEN RETURN false; END IF;
  SELECT count(*) FILTER (WHERE membership.is_selected),
         (array_agg(membership.id) FILTER (WHERE membership.is_selected))[1]
    INTO selected_count, current_selected_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_application_user_id AND membership.ended_at IS NULL;
  IF selected_count > 1 OR current_selected_id IS DISTINCT FROM p_expected_selected_membership_id THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.household_membership AS target
    WHERE target.household_id = p_household_id AND target.application_user_id = p_application_user_id AND target.ended_at IS NULL) THEN RETURN false; END IF;
  UPDATE public.household_membership AS membership SET is_selected = false
   WHERE membership.application_user_id = p_application_user_id AND membership.ended_at IS NULL
     AND membership.is_selected AND membership.household_id <> p_household_id;
  UPDATE public.household_membership AS membership SET is_selected = true
   WHERE membership.application_user_id = p_application_user_id AND membership.household_id = p_household_id
     AND membership.ended_at IS NULL AND NOT membership.is_selected;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_selection_from_core(uuid, uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.persist_household_membership_role_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_target_user_id uuid, p_membership_id uuid,
  p_expected_actor_role_version integer, p_expected_role_version integer, p_new_role text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE current_role text;
DECLARE current_version integer;
DECLARE actor_role text;
DECLARE actor_version integer;
DECLARE actor_selected boolean;
BEGIN
  IF NOT public.lock_household_command_state(p_actor_user_id, p_household_id, p_target_user_id, p_membership_id, 'membership') THEN RETURN false; END IF;
  IF p_new_role IS NULL OR p_new_role NOT IN ('administrator', 'member') OR p_expected_role_version IS NULL OR p_expected_role_version < 1 OR p_expected_actor_role_version IS NULL OR p_expected_actor_role_version < 1 THEN
    RAISE EXCEPTION 'Invalid accepted membership role state' USING ERRCODE = '22023';
  END IF;
  SELECT membership.role, membership.role_version, membership.is_selected INTO actor_role, actor_version, actor_selected
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id AND membership.application_user_id = p_actor_user_id AND membership.ended_at IS NULL;
  IF NOT FOUND OR actor_role <> 'administrator' OR NOT actor_selected OR actor_version <> p_expected_actor_role_version THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.application_user AS account WHERE account.id = p_target_user_id AND account.active) THEN RETURN false; END IF;
  SELECT membership.role, membership.role_version INTO current_role, current_version
    FROM public.household_membership AS membership
   WHERE membership.id = p_membership_id AND membership.household_id = p_household_id
     AND membership.application_user_id = p_target_user_id AND membership.ended_at IS NULL;
  IF NOT FOUND OR current_version <> p_expected_role_version OR current_role = p_new_role THEN RETURN false; END IF;
  -- Integrity backstop for direct runtime invocation. Core applies this business policy first.
  IF current_role = 'administrator' AND p_new_role = 'member' AND
     (SELECT count(*) FROM public.household_membership AS membership
       JOIN public.application_user AS account ON account.id = membership.application_user_id
      WHERE membership.household_id = p_household_id AND membership.role = 'administrator'
        AND membership.ended_at IS NULL AND account.active) <= 1 THEN RETURN false; END IF;
  UPDATE public.household_membership AS membership SET role = p_new_role, role_version = current_version + 1
   WHERE membership.id = p_membership_id AND membership.household_id = p_household_id
     AND membership.application_user_id = p_target_user_id AND membership.role_version = p_expected_role_version
     AND membership.ended_at IS NULL;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_membership_role_from_core(uuid, uuid, uuid, uuid, integer, integer, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.persist_household_membership_end_from_core(
  p_actor_user_id uuid, p_household_id uuid, p_target_user_id uuid, p_membership_id uuid,
  p_expected_actor_role_version integer, p_expected_role_version integer, p_end_reason text, p_ended_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE actor_membership_id uuid;
DECLARE actor_role text;
DECLARE actor_version integer;
DECLARE actor_selected boolean;
BEGIN
  IF p_end_reason IS NULL OR p_end_reason NOT IN ('admin-removed', 'voluntary-exit') OR p_ended_at IS NULL
     OR p_expected_role_version IS NULL OR p_expected_role_version < 1
     OR p_expected_actor_role_version IS NULL OR p_expected_actor_role_version < 1 THEN
    RAISE EXCEPTION 'Invalid accepted membership end state' USING ERRCODE = '22023';
  END IF;
  IF p_end_reason = 'admin-removed' AND p_actor_user_id = p_target_user_id THEN RETURN false; END IF;
  IF NOT public.lock_household_command_state(p_actor_user_id, p_household_id, p_target_user_id, p_membership_id, 'membership') THEN RETURN false; END IF;
  SELECT actor.id, actor.role, actor.role_version, actor.is_selected
    INTO actor_membership_id, actor_role, actor_version, actor_selected
    FROM public.household_membership AS actor
   WHERE actor.household_id = p_household_id AND actor.application_user_id = p_actor_user_id AND actor.ended_at IS NULL;
  IF p_end_reason = 'admin-removed' AND
     (NOT FOUND OR actor_role <> 'administrator' OR NOT actor_selected OR actor_version <> p_expected_actor_role_version) THEN RETURN false; END IF;
  IF p_end_reason = 'voluntary-exit' AND
     (p_actor_user_id <> p_target_user_id OR NOT FOUND OR NOT actor_selected OR actor_version <> p_expected_role_version OR actor_membership_id <> p_membership_id) THEN RETURN false; END IF;
  -- Integrity backstop for direct runtime invocation; Core evaluates the policy first under these locks.
  IF EXISTS (SELECT 1 FROM public.household_membership AS target
    JOIN public.application_user AS account ON account.id = target.application_user_id
    WHERE target.id = p_membership_id AND target.household_id = p_household_id
      AND target.application_user_id = p_target_user_id AND target.role = 'administrator'
      AND target.ended_at IS NULL AND account.active
      AND (SELECT count(*) FROM public.household_membership AS admin_membership
        JOIN public.application_user AS admin_account ON admin_account.id = admin_membership.application_user_id
        WHERE admin_membership.household_id = p_household_id AND admin_membership.role = 'administrator'
          AND admin_membership.ended_at IS NULL AND admin_account.active) <= 1) THEN RETURN false; END IF;
  UPDATE public.household_membership AS membership
     SET ended_at = p_ended_at, ended_by_user_id = p_actor_user_id, end_reason = p_end_reason, is_selected = false
   WHERE membership.id = p_membership_id AND membership.household_id = p_household_id
     AND membership.application_user_id = p_target_user_id AND membership.role_version = p_expected_role_version
     AND membership.ended_at IS NULL;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.persist_household_membership_end_from_core(uuid, uuid, uuid, uuid, integer, integer, text, timestamptz) FROM PUBLIC;
