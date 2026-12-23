CREATE OR REPLACE FUNCTION public.guard_household_agreement_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agreement versions are immutable'; END IF;
  IF OLD.id <> NEW.id OR OLD.agreement_id <> NEW.agreement_id OR OLD.version <> NEW.version
     OR OLD.proposed_by_user_id <> NEW.proposed_by_user_id OR OLD.proposed_at <> NEW.proposed_at THEN
    RAISE EXCEPTION 'agreement version terms are immutable';
  END IF;
  IF OLD.state <> NEW.state AND NOT (
    (OLD.state = 'proposed' AND NEW.state IN ('active', 'rejected', 'withdrawn')) OR
    (OLD.state = 'active' AND NEW.state = 'superseded')
  ) THEN RAISE EXCEPTION 'invalid agreement version transition'; END IF;
  IF OLD.effective_from IS DISTINCT FROM NEW.effective_from AND NOT
     (OLD.state = 'proposed' AND NEW.state = 'active') THEN
    RAISE EXCEPTION 'agreement activation time is immutable';
  END IF;
  IF OLD.effective_until IS DISTINCT FROM NEW.effective_until AND NOT
     (OLD.state = 'active' AND NEW.state = 'superseded') THEN
    RAISE EXCEPTION 'agreement effective end is immutable';
  END IF;
  IF OLD.terminal_at IS DISTINCT FROM NEW.terminal_at AND NOT
     (OLD.state = 'proposed' AND NEW.state IN ('rejected', 'withdrawn')) THEN
    RAISE EXCEPTION 'agreement terminal time is immutable';
  END IF;
  RETURN NEW;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guard_household_agreement_version() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_household_agreement_participant()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
DECLARE version_state text;
DECLARE version_proposed_at timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agreement participant history is immutable'; END IF;
  SELECT version.state, version.proposed_at INTO version_state, version_proposed_at
    FROM public.household_agreement_version AS version WHERE version.id = NEW.version_id;
  IF TG_OP = 'INSERT' THEN
    IF version_state <> 'proposed' THEN
      RAISE EXCEPTION 'participants can only be inserted into a proposed agreement version';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.version_id <> NEW.version_id OR OLD.agreement_id <> NEW.agreement_id OR
     OLD.household_id <> NEW.household_id OR OLD.membership_id <> NEW.membership_id OR
     OLD.application_user_id <> NEW.application_user_id OR
     OLD.weight_basis_points <> NEW.weight_basis_points THEN
    RAISE EXCEPTION 'agreement terms and participant identity are immutable';
  END IF;
  IF version_state <> 'proposed' OR OLD.consent <> 'pending' OR
     NEW.consent NOT IN ('confirmed', 'rejected') OR NEW.decided_at IS NULL OR
     NEW.decided_at < version_proposed_at THEN
    RAISE EXCEPTION 'invalid agreement consent transition';
  END IF;
  RETURN NEW;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guard_household_agreement_participant() FROM PUBLIC;
