-- Canonical runtime function grants. Execute only through tooling/neon/roles.mjs
-- using the authenticated migration role, which owns these functions.
BEGIN;

SELECT pg_advisory_xact_lock(
  hashtextextended(current_database() || ':home-os:role-provisioning', 0)
);

DO $home_os_runtime_functions$
DECLARE
  expected_database text := current_setting('home_os.expected_database');
  expected_migrator text := current_setting('home_os.migrator_role');
  runtime text := current_setting('home_os.runtime_role');
  expected_runtime_login boolean := current_setting('home_os.expected_runtime_login')::boolean;
  function_signature text;
  function_oid regprocedure;
BEGIN
  IF current_database() <> expected_database
     OR current_user <> expected_migrator
     OR expected_migrator !~ '^home_os_(migrator|f0_m_[a-f0-9]+)$'
     OR runtime !~ '^home_os_(runtime|f0_r_[a-f0-9]+)$' THEN
    RAISE EXCEPTION 'Runtime function grant identity mismatch';
  END IF;
  IF expected_database <> 'neondb'
     AND expected_database <> 'home_os_f0_roles_test'
     AND expected_database !~ '^home_os_roles_[a-f0-9]+$'
     AND expected_database !~ '^home_os_migration_[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'Runtime function grant database is outside the allowlist';
  END IF;
  IF (SELECT rolcanlogin FROM pg_roles WHERE rolname = runtime) IS DISTINCT FROM expected_runtime_login
     OR (SELECT rolcanlogin FROM pg_roles WHERE rolname = expected_migrator) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Runtime and migrator login states do not match the fenced reconciliation contract';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members membership
    JOIN pg_roles member_role ON member_role.oid = membership.member
    WHERE member_role.rolname IN (expected_migrator, runtime)
  ) THEN
    RAISE EXCEPTION 'Provisioned roles must not inherit role memberships';
  END IF;

  FOREACH function_signature IN ARRAY ARRAY[
    'public.lock_active_application_user(uuid)',
    'public.lock_household_command_state(uuid,uuid,uuid,uuid,text)',
    'public.persist_household_name_from_core(uuid,uuid,text,text)',
    'public.persist_household_selection_from_core(uuid,uuid,uuid)',
    'public.persist_household_membership_role_from_core(uuid,uuid,uuid,uuid,integer,integer,text)',
    'public.persist_household_membership_end_from_core(uuid,uuid,uuid,uuid,integer,integer,text,timestamptz)',
    'public.lock_household_admission_decision_from_core(uuid,uuid)',
    'public.persist_household_admission_decision_from_core(uuid,uuid,text,text,timestamptz,uuid,uuid)',
    'public.lock_household_invitation_issue_facts_from_core(uuid,uuid,uuid)',
    'public.persist_household_invitation_issue_from_core(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz)',
    'public.lock_household_invitation_claim_facts_from_core(uuid,text,timestamptz)',
    'public.record_household_invitation_claim_failure_from_core(uuid,timestamptz)',
    'public.persist_household_invitation_transition_from_core(uuid,uuid,text,text,uuid,timestamptz,uuid)',
    'public.rename_selected_household(uuid,uuid,text,text)',
    'public.issue_household_invitation(uuid,uuid,uuid,uuid,text,timestamptz)',
    'public.select_my_household(uuid,uuid)',
    'public.change_household_member_role(uuid,uuid,uuid,uuid,text,integer,integer)',
    'public.remove_household_member(uuid,uuid,uuid,uuid,integer,integer,timestamptz)',
    'public.leave_household_membership(uuid,uuid,uuid,integer,timestamptz)',
    'public.list_household_invitations(uuid,timestamptz)',
    'public.revoke_household_invitation(uuid,uuid,timestamptz)',
    'public.claim_household_invitation(uuid,text,timestamptz)',
    'public.get_my_admission_requests(uuid,timestamptz)',
    'public.withdraw_admission_request(uuid,uuid,timestamptz)',
    'public.decide_household_admission(uuid,uuid,text,timestamptz)',
    'public.propose_household_agreement(uuid,uuid,uuid,uuid,uuid,jsonb,timestamptz)',
    'public.decide_household_agreement(uuid,uuid,text,timestamptz)',
    'public.withdraw_household_agreement_proposal(uuid,uuid,timestamptz)',
    'public.lock_household_agreement_proposal_facts_from_core(uuid,uuid,uuid[])',
    'public.persist_household_agreement_proposal_from_core(uuid,uuid,uuid,uuid,uuid,integer,timestamptz,jsonb)',
    'public.lock_household_agreement_decision_facts_from_core(uuid,uuid)',
    'public.persist_household_agreement_decision_from_core(uuid,uuid,text,uuid,text,timestamptz,text,timestamptz,timestamptz,uuid,timestamptz)',
    'public.persist_household_agreement_withdrawal_from_core(uuid,uuid,uuid,text,timestamptz)',
    'public.list_my_household_agreements(uuid)',
    'public.lock_household_expense_registration_from_core(uuid,uuid,uuid,uuid[])',
    'public.persist_household_expense_from_core(uuid,uuid,jsonb)',
    'public.list_my_household_expenses(uuid,date,date)',
    'public.get_my_household_expense(uuid,uuid)'
  ] LOOP
    function_oid := to_regprocedure(function_signature);
    IF function_oid IS NOT NULL THEN
      IF (SELECT proowner FROM pg_proc WHERE oid = function_oid) <> (SELECT oid FROM pg_roles WHERE rolname = expected_migrator) THEN
        RAISE EXCEPTION 'Runtime function ownership differs from the migration role';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_proc function
        WHERE function.oid = function_oid
          AND function.prosecdef
          AND function.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
      ) THEN
        RAISE EXCEPTION 'Runtime function hardening does not match the approved contract';
      END IF;
      IF EXISTS (
        SELECT 1 FROM pg_proc function
        CROSS JOIN LATERAL aclexplode(coalesce(function.proacl, acldefault('f', function.proowner))) acl
        WHERE function.oid = function_oid
          AND acl.grantee = 0
          AND acl.privilege_type = 'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'PUBLIC has unexpected EXECUTE on a runtime function';
      END IF;
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', function_signature, runtime);
      IF NOT has_function_privilege(runtime, function_signature, 'EXECUTE') THEN
        RAISE EXCEPTION 'Canonical runtime function grant did not become effective';
      END IF;
    END IF;
  END LOOP;
  IF to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,text)') IS NOT NULL THEN
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.lock_household_command_state(uuid,uuid,uuid,text) FROM %I', runtime);
  END IF;
END
$home_os_runtime_functions$;

COMMIT;
