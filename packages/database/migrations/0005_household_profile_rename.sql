CREATE FUNCTION public.rename_selected_household(
  p_application_user_id uuid,
  p_household_id uuid,
  p_expected_name text,
  p_new_name text
)
RETURNS TABLE (outcome text, current_name text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  membership_role text;
  membership_is_selected boolean;
  stored_name text;
BEGIN
  IF p_new_name IS NULL
     OR char_length(p_new_name) NOT BETWEEN 1 AND 80
     OR p_new_name <> btrim(p_new_name) THEN
    outcome := 'invalid-name';
    current_name := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  IF NOT public.lock_active_application_user(p_application_user_id) THEN
    outcome := 'account-inactive';
    current_name := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT membership.role, membership.is_selected
    INTO membership_role, membership_is_selected
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id = p_application_user_id
   FOR UPDATE;

  IF NOT FOUND OR membership_role <> 'administrator' THEN
    outcome := 'not-authorized';
    current_name := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  IF NOT membership_is_selected THEN
    outcome := 'not-selected';
    current_name := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT household.name
    INTO stored_name
    FROM public.household
   WHERE household.id = p_household_id
   FOR UPDATE;

  IF NOT FOUND THEN
    outcome := 'not-authorized';
    current_name := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  IF stored_name = p_new_name THEN
    outcome := 'unchanged';
    current_name := stored_name;
    RETURN NEXT;
    RETURN;
  END IF;

  IF stored_name IS DISTINCT FROM p_expected_name THEN
    outcome := 'conflict';
    current_name := stored_name;
    RETURN NEXT;
    RETURN;
  END IF;

  UPDATE public.household
     SET name = p_new_name
   WHERE id = p_household_id;

  outcome := 'updated';
  current_name := p_new_name;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.rename_selected_household(uuid, uuid, text, text)
  FROM PUBLIC;
