-- Custom SQL migration file, put your code below! --
-- Preserve legacy rename's membership-before-Household lock order while the
-- published Worker remains in the compatibility window. The target account may
-- be absent for a stale membership command; the Household state still loads so
-- Core can return the exact target-not-member result under household locking.
CREATE OR REPLACE FUNCTION public.lock_household_command_state(
  p_actor_user_id uuid, p_household_id uuid, p_target_user_id uuid, p_scope text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE first_user_id uuid;
DECLARE second_user_id uuid;
BEGIN
  IF p_actor_user_id IS NULL OR p_scope IS NULL
     OR p_scope NOT IN ('selection', 'profile', 'membership')
     OR (p_scope = 'selection' AND (p_household_id IS NOT NULL OR p_target_user_id IS NOT NULL))
     OR (p_scope <> 'selection' AND p_household_id IS NULL)
     OR (p_scope <> 'membership' AND p_target_user_id IS NOT NULL) THEN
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
     WHERE membership.household_id = p_household_id AND membership.application_user_id = p_actor_user_id FOR UPDATE;
  END IF;
  IF p_household_id IS NOT NULL THEN
    PERFORM household.id FROM public.household AS household WHERE household.id = p_household_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  IF p_scope = 'selection' THEN
    PERFORM membership.id FROM public.household_membership AS membership
     WHERE membership.application_user_id = p_actor_user_id
     ORDER BY membership.household_id, membership.id FOR UPDATE;
  ELSIF p_scope = 'profile' THEN
    NULL;
  ELSE
    PERFORM membership.id FROM public.household_membership AS membership
     WHERE membership.household_id = p_household_id
     ORDER BY membership.application_user_id, membership.id FOR UPDATE;
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_household_command_state(uuid, uuid, uuid, text) FROM PUBLIC;
