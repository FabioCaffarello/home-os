ALTER TABLE "household_membership" ADD CONSTRAINT "household_membership_period_bounds_check" CHECK ("household_membership"."ended_at" is null or "household_membership"."ended_at" >= "household_membership"."created_at");
--> statement-breakpoint
CREATE FUNCTION public.enforce_household_membership_period_nonoverlap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.application_user_id::text, 4815162342)
  );

  IF NEW.ended_at IS NOT NULL AND NEW.ended_at < NEW.created_at THEN
    NEW.ended_at := NEW.created_at;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.household_membership AS existing
     WHERE existing.household_id = NEW.household_id
       AND existing.application_user_id = NEW.application_user_id
       AND existing.id IS DISTINCT FROM NEW.id
       AND pg_catalog.tstzrange(existing.created_at, existing.ended_at, '[)')
           && pg_catalog.tstzrange(NEW.created_at, NEW.ended_at, '[)')
  ) THEN
    RAISE EXCEPTION 'Household membership periods must not overlap'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.enforce_household_membership_period_nonoverlap()
  FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER household_membership_period_nonoverlap
  BEFORE INSERT OR UPDATE OF household_id, application_user_id, created_at, ended_at
  ON public.household_membership
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_household_membership_period_nonoverlap();
