-- Home OS PostgreSQL role baseline. Execute through tooling/neon/roles.mjs;
-- that runner supplies and validates the expected local target and role names.
BEGIN;

SELECT pg_advisory_xact_lock(
  hashtextextended(current_database() || ':home-os:role-provisioning', 0)
);

DO $home_os_roles$
DECLARE
  role_mode text := current_setting('home_os.role_mode');
  expected_database text := current_setting('home_os.expected_database');
  expected_admin text := current_setting('home_os.expected_admin');
  migrator text := current_setting('home_os.migrator_role');
  runtime text := current_setting('home_os.runtime_role');
  migrator_temp_password text := nullif(current_setting('home_os.migrator_temp_password', true), '');
  runtime_temp_password text := nullif(current_setting('home_os.runtime_temp_password', true), '');
  expected_migrator_login boolean := current_setting('home_os.expected_migrator_login')::boolean;
  expected_runtime_login boolean := current_setting('home_os.expected_runtime_login')::boolean;
  item record;
  household_table text;
  household_function text;
  found_role record;
  temporary_password text;
BEGIN
  IF role_mode NOT IN ('bootstrap', 'reconcile') THEN
    RAISE EXCEPTION 'Unsupported role provisioning mode';
  END IF;
  IF current_database() <> expected_database THEN
    RAISE EXCEPTION 'Database identity mismatch';
  END IF;
  IF current_user <> expected_admin THEN
    RAISE EXCEPTION 'Administrative role identity mismatch';
  END IF;
  IF (expected_database <> 'neondb'
      AND expected_database <> 'home_os_f0_roles_test'
      AND expected_database !~ '^home_os_roles_[a-f0-9]+$'
      AND expected_database !~ '^home_os_migration_[a-f0-9]{32}$')
     OR (expected_admin <> 'neondb_owner' AND expected_admin <> 'home_os_local') THEN
    RAISE EXCEPTION 'Database or administrative role is outside the provisioning allowlist';
  END IF;
  IF migrator = runtime OR migrator !~ '^home_os_(migrator|f0_m_[a-f0-9]+)$'
     OR runtime !~ '^home_os_(runtime|f0_r_[a-f0-9]+)$' THEN
    RAISE EXCEPTION 'Unexpected role names';
  END IF;

  FOR item IN SELECT unnest(ARRAY[migrator, runtime]) AS role_name LOOP
    SELECT oid, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
           rolcreaterole, rolreplication, rolbypassrls
      INTO found_role
      FROM pg_roles
     WHERE rolname = item.role_name;

    IF NOT FOUND THEN
      IF role_mode = 'reconcile' THEN
        RAISE EXCEPTION 'Post-migration reconciliation requires existing roles';
      END IF;
      temporary_password := CASE item.role_name
        WHEN migrator THEN migrator_temp_password
        WHEN runtime THEN runtime_temp_password
      END;
      IF temporary_password IS NULL OR temporary_password !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'A one-time random bootstrap password is required for a new role';
      END IF;
      EXECUTE format(
        'CREATE ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
        item.role_name,
        temporary_password
      );
    ELSIF found_role.rolinherit
       OR found_role.rolsuper OR found_role.rolcreatedb
       OR found_role.rolcreaterole OR found_role.rolreplication
       OR found_role.rolbypassrls THEN
      RAISE EXCEPTION 'Existing role attributes do not match the least-privilege contract';
    ELSIF role_mode = 'reconcile' AND found_role.rolcanlogin IS DISTINCT FROM (
      CASE item.role_name
        WHEN migrator THEN expected_migrator_login
        WHEN runtime THEN expected_runtime_login
      END) THEN
      RAISE EXCEPTION 'Role login state changed during reconciliation preflight';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
      FROM pg_auth_members m
      JOIN pg_roles member_role ON member_role.oid = m.member
     WHERE member_role.rolname IN (migrator, runtime)
  ) THEN
    RAISE EXCEPTION 'Provisioned roles must not inherit membership in another role';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_default_acl d
      JOIN pg_roles owner_role ON owner_role.oid = d.defaclrole
      CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
      LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
     WHERE owner_role.rolname = migrator
       AND (acl.grantee = 0 OR grantee.rolname = runtime)
  ) THEN
    RAISE EXCEPTION 'Unexpected default privileges grant access to runtime or PUBLIC';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'public') THEN
    RAISE EXCEPTION 'Required public schema is absent';
  END IF;
  IF pg_get_userbyid((SELECT nspowner FROM pg_namespace WHERE nspname = 'public')) = runtime THEN
    RAISE EXCEPTION 'Runtime role unexpectedly owns the public schema';
  END IF;
  IF pg_get_userbyid((SELECT nspowner FROM pg_namespace WHERE nspname = 'public')) <> 'pg_database_owner' THEN
    RAISE EXCEPTION 'Public schema ownership is unexpected';
  END IF;

  -- Drizzle issues CREATE SCHEMA IF NOT EXISTS for its migration schema on every
  -- run; PostgreSQL requires database CREATE even when the schema already exists.
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO %I', current_database(), migrator);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), runtime);
  IF has_database_privilege(runtime, current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Runtime role has an unexpected database CREATE privilege';
  END IF;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', migrator);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', runtime);
  IF has_schema_privilege(runtime, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Runtime role has an unexpected CREATE privilege on public';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'drizzle') THEN
    EXECUTE 'CREATE SCHEMA drizzle';
  END IF;
  IF pg_get_userbyid((SELECT nspowner FROM pg_namespace WHERE nspname = 'drizzle')) = runtime THEN
    RAISE EXCEPTION 'Runtime role unexpectedly owns the migration schema';
  END IF;
  IF pg_get_userbyid((SELECT nspowner FROM pg_namespace WHERE nspname = 'drizzle')) NOT IN (expected_admin, migrator) THEN
    RAISE EXCEPTION 'Migration schema ownership is unexpected';
  END IF;
  EXECUTE format('GRANT USAGE, CREATE ON SCHEMA drizzle TO %I', migrator);

  IF EXISTS (
    SELECT 1
      FROM pg_namespace n
      CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) acl
      LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
     WHERE n.nspname = 'drizzle'
       AND (acl.grantee = 0 OR grantee.rolname = runtime)
       AND acl.privilege_type IN ('USAGE', 'CREATE')
  ) THEN
    RAISE EXCEPTION 'Runtime role has an unexpected direct grant on migration schema';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(coalesce(
        c.relacl,
        CASE WHEN c.relkind = 'S'
          THEN acldefault('S'::"char", c.relowner)
          ELSE acldefault('r'::"char", c.relowner)
        END
      )) acl
      LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
     WHERE n.nspname = 'drizzle'
       AND (acl.grantee = 0 OR grantee.rolname = runtime)
  ) THEN
    RAISE EXCEPTION 'Runtime role or PUBLIC has an unexpected grant on migration objects';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'drizzle')
       AND pg_get_userbyid(c.relowner) = runtime
  ) THEN
    RAISE EXCEPTION 'Runtime role unexpectedly owns a managed database object';
  END IF;

  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL
     AND pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = to_regclass('drizzle.__drizzle_migrations'))) <> migrator THEN
    RAISE EXCEPTION 'Migration history is not owned by the migration role';
  END IF;

  IF to_regclass('public.application_metadata') IS NOT NULL THEN
    IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = to_regclass('public.application_metadata'))) <> migrator THEN
      RAISE EXCEPTION 'application_metadata is not owned by the migration role';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
       WHERE c.oid = to_regclass('public.application_metadata')
         AND acl.grantee = 0
    ) THEN
      RAISE EXCEPTION 'PUBLIC has unexpected privileges on application_metadata';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
        JOIN pg_roles grantee ON grantee.oid = acl.grantee
       WHERE c.oid = to_regclass('public.application_metadata')
         AND grantee.rolname = runtime
         AND acl.privilege_type <> 'SELECT'
    ) THEN
      RAISE EXCEPTION 'Runtime role has unexpected privileges on application_metadata';
    END IF;
    EXECUTE format('GRANT SELECT ON TABLE public.application_metadata TO %I', runtime);
    IF NOT has_table_privilege(runtime, 'public.application_metadata', 'SELECT') THEN
      RAISE EXCEPTION 'Runtime SELECT grant did not become effective';
    END IF;
  END IF;

  IF to_regclass('public.application_user') IS NOT NULL THEN
    IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = to_regclass('public.application_user'))) <> migrator THEN
      RAISE EXCEPTION 'application_user is not owned by the migration role';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
       WHERE c.oid = to_regclass('public.application_user')
         AND acl.grantee = 0
    ) THEN
      RAISE EXCEPTION 'PUBLIC has unexpected privileges on application_user';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
        JOIN pg_roles grantee ON grantee.oid = acl.grantee
       WHERE c.oid = to_regclass('public.application_user')
         AND grantee.rolname = runtime
         AND acl.privilege_type <> 'SELECT'
    ) THEN
      RAISE EXCEPTION 'Runtime role has unexpected privileges on application_user';
    END IF;
    EXECUTE format('GRANT SELECT ON TABLE public.application_user TO %I', runtime);
    IF NOT has_table_privilege(runtime, 'public.application_user', 'SELECT') THEN
      RAISE EXCEPTION 'Runtime SELECT grant on application_user did not become effective';
    END IF;
  END IF;

  IF to_regprocedure('public.lock_active_application_user(uuid)') IS NOT NULL THEN
    IF pg_get_userbyid((
      SELECT proowner FROM pg_proc
       WHERE oid = 'public.lock_active_application_user(uuid)'::regprocedure
    )) <> migrator THEN
      RAISE EXCEPTION 'Household account lock function is not owned by the migration role';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc function
       WHERE function.oid = 'public.lock_active_application_user(uuid)'::regprocedure
         AND function.prosecdef
         AND function.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
    ) THEN
      RAISE EXCEPTION 'Household account lock function hardening does not match the approved contract';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM pg_proc function
        CROSS JOIN LATERAL aclexplode(coalesce(
          function.proacl,
          acldefault('f', function.proowner)
        )) acl
       WHERE function.oid = 'public.lock_active_application_user(uuid)'::regprocedure
         AND acl.grantee = 0
         AND acl.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'PUBLIC has unexpected EXECUTE on the Household account lock function';
    END IF;
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION public.lock_active_application_user(uuid) TO %I',
      runtime
    );
    IF NOT has_function_privilege(runtime, 'public.lock_active_application_user(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'Household account lock EXECUTE grant did not become effective';
    END IF;
  END IF;

  IF to_regprocedure('public.rename_selected_household(uuid,uuid,text,text)') IS NOT NULL THEN
    IF pg_get_userbyid((
      SELECT proowner FROM pg_proc
       WHERE oid = 'public.rename_selected_household(uuid,uuid,text,text)'::regprocedure
    )) <> migrator THEN
      RAISE EXCEPTION 'Household rename function is not owned by the migration role';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc function
       WHERE function.oid = 'public.rename_selected_household(uuid,uuid,text,text)'::regprocedure
         AND function.prosecdef
         AND function.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
    ) THEN
      RAISE EXCEPTION 'Household rename function hardening does not match the approved contract';
    END IF;
    IF EXISTS (
      SELECT 1
        FROM pg_proc function
        CROSS JOIN LATERAL aclexplode(coalesce(
          function.proacl,
          acldefault('f', function.proowner)
        )) acl
       WHERE function.oid = 'public.rename_selected_household(uuid,uuid,text,text)'::regprocedure
         AND acl.grantee = 0
         AND acl.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'PUBLIC has unexpected EXECUTE on the Household rename function';
    END IF;
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION public.rename_selected_household(uuid, uuid, text, text) TO %I',
      runtime
    );
    IF NOT has_function_privilege(
      runtime,
      'public.rename_selected_household(uuid,uuid,text,text)',
      'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'Household rename EXECUTE grant did not become effective';
    END IF;
  END IF;

  FOREACH household_function IN ARRAY ARRAY[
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
    'public.list_my_household_agreements(uuid)'
  ] LOOP
    IF to_regprocedure(household_function) IS NOT NULL THEN
      IF pg_get_userbyid((SELECT function.proowner FROM pg_proc function
                           WHERE function.oid = to_regprocedure(household_function))) <> migrator THEN
        RAISE EXCEPTION 'Household admission function is not owned by the migration role';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_proc function
         WHERE function.oid = to_regprocedure(household_function)
           AND function.prosecdef
           AND function.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
      ) THEN
        RAISE EXCEPTION 'Household admission function hardening does not match the approved contract';
      END IF;
      IF EXISTS (
        SELECT 1 FROM pg_proc function
        CROSS JOIN LATERAL aclexplode(coalesce(
          function.proacl, acldefault('f', function.proowner)
        )) acl
         WHERE function.oid = to_regprocedure(household_function)
           AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'PUBLIC has unexpected EXECUTE on a Household admission function';
      END IF;
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', household_function, runtime);
      IF NOT has_function_privilege(runtime, household_function, 'EXECUTE') THEN
        RAISE EXCEPTION 'Household admission function EXECUTE grant did not become effective';
      END IF;
    END IF;
  END LOOP;

  FOREACH household_table IN ARRAY ARRAY[
    'household',
    'household_membership',
    'household_onboarding'
  ] LOOP
    IF to_regclass(format('public.%I', household_table)) IS NOT NULL THEN
      IF pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = to_regclass(format('public.%I', household_table))
      )) <> migrator THEN
        RAISE EXCEPTION 'Household tables must be owned by the migration role';
      END IF;
      IF EXISTS (
        SELECT 1
          FROM pg_class c
          CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
         WHERE c.oid = to_regclass(format('public.%I', household_table))
           AND acl.grantee = 0
      ) THEN
        RAISE EXCEPTION 'PUBLIC has unexpected privileges on Household tables';
      END IF;
      IF EXISTS (
        SELECT 1
          FROM pg_class c
          CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
          JOIN pg_roles grantee ON grantee.oid = acl.grantee
         WHERE c.oid = to_regclass(format('public.%I', household_table))
           AND grantee.rolname = runtime
           AND acl.privilege_type NOT IN ('SELECT', 'INSERT')
      ) THEN
        RAISE EXCEPTION 'Runtime has unexpected write privileges on Household tables';
      END IF;
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO %I', household_table, runtime);
      IF NOT has_table_privilege(runtime, format('public.%I', household_table), 'SELECT, INSERT') THEN
        RAISE EXCEPTION 'Household runtime grants did not become effective';
      END IF;
    END IF;
  END LOOP;

  FOREACH household_table IN ARRAY ARRAY[
    'household_invitation',
    'household_claim_attempt',
    'household_agreement',
    'household_agreement_version',
    'household_agreement_participant'
  ] LOOP
    IF to_regclass(format('public.%I', household_table)) IS NOT NULL THEN
      IF pg_get_userbyid((
        SELECT relowner FROM pg_class
         WHERE oid = to_regclass(format('public.%I', household_table))
      )) <> migrator THEN
        RAISE EXCEPTION 'Household admission tables must be owned by the migration role';
      END IF;
      IF EXISTS (
        SELECT 1
          FROM pg_class table_row
          CROSS JOIN LATERAL aclexplode(coalesce(
            table_row.relacl, acldefault('r', table_row.relowner)
          )) acl
         WHERE table_row.oid = to_regclass(format('public.%I', household_table))
           AND (acl.grantee = 0 OR acl.grantee = (SELECT oid FROM pg_roles WHERE rolname = runtime))
      ) THEN
        RAISE EXCEPTION 'Household admission tables must not be directly accessible to PUBLIC or runtime';
      END IF;
    END IF;
  END LOOP;
END
$home_os_roles$;

COMMIT;
