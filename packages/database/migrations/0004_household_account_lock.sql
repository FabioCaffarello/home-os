CREATE FUNCTION public.lock_active_application_user(p_application_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM 1
    FROM public.application_user
   WHERE id = p_application_user_id
     AND active
   FOR SHARE;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.lock_active_application_user(uuid) FROM PUBLIC;
