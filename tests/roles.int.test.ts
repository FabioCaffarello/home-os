import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  inspectMigrationHistory,
  readBaselineArtifacts,
} from "../packages/database/src/migration-safety.js";
import {
  inspectReleaseReaderPrivileges,
  verifyReleaseReaderPrivileges,
} from "../tooling/neon/release-reader-contract.js";
import {
  enableProvisionedRoleLogins,
  provisionRoles,
  reconcileRolePrivileges,
} from "../tooling/neon/roles.mjs";

const input = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !input ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    input,
  )
)
  throw new Error("A dedicated local test database is required");

it("provisions isolated least-privilege roles used by the migration runner", async () => {
  const suffix = randomUUID().replaceAll("-", "");
  const database = `home_os_roles_${suffix}`;
  const migrator = `home_os_f0_m_${suffix}`;
  const runtime = `home_os_f0_r_${suffix}`;
  const releaseReader = `home_os_f0_reader_${suffix}`;
  const password = randomBytes(32).toString("hex");
  const releaseReaderPassword = randomBytes(32).toString("hex");
  const prefixFolder = mkdtempSync(join(tmpdir(), "home-os-role-prefix-"));
  const admin = new pg.Client({ connectionString: input });
  let databaseCreated = false;
  let rolesCreated = false;
  let releaseReaderCreated = false;

  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(database)}`);
    databaseCreated = true;

    const targetUrl = new URL(input);
    targetUrl.pathname = `/${database}`;
    const target = new pg.Client({ connectionString: targetUrl.toString() });
    await target.connect();
    try {
      await provisionRoles(target, {
        database,
        admin: "home_os_local",
        migrator,
        runtime,
      });
      rolesCreated = true;

      const noLogin = await target.query(
        "select bool_and(not rolcanlogin) as roles_are_no_login from pg_roles where rolname = any($1::text[])",
        [[migrator, runtime]],
      );
      expect(noLogin.rows[0]?.roles_are_no_login).toBe(true);

      await target.query(
        "select set_config('home_os.test_password', $1, false)",
        [password],
      );
      await target.query(`
        DO $password$
        BEGIN
          EXECUTE format('ALTER ROLE %I PASSWORD %L', current_setting('home_os.migrator_role'), current_setting('home_os.test_password'));
          EXECUTE format('ALTER ROLE %I PASSWORD %L', current_setting('home_os.runtime_role'), current_setting('home_os.test_password'));
        END
        $password$
      `);
      await target.query("RESET home_os.test_password");
      await enableProvisionedRoleLogins(target, {
        database,
        admin: "home_os_local",
        migrator,
        runtime,
      });
    } finally {
      await target.end();
    }

    const migratorUrl = new URL(input);
    migratorUrl.pathname = `/${database}`;
    migratorUrl.username = migrator;
    migratorUrl.password = password;
    const migratorClient = new pg.Client({
      connectionString: migratorUrl.toString(),
      connectionTimeoutMillis: 3000,
    });
    await migratorClient.connect();
    try {
      const journal = JSON.parse(
        readFileSync("packages/database/migrations/meta/_journal.json", "utf8"),
      );
      journal.entries = journal.entries.slice(0, 4);
      mkdirSync(join(prefixFolder, "meta"));
      writeFileSync(
        join(prefixFolder, "meta", "_journal.json"),
        JSON.stringify(journal),
      );
      for (const entry of journal.entries)
        writeFileSync(
          join(prefixFolder, `${entry.tag}.sql`),
          readFileSync(`packages/database/migrations/${entry.tag}.sql`),
        );
      await migrate(drizzle(migratorClient), {
        migrationsFolder: prefixFolder,
      });
      const prefixState = await migratorClient.query(
        "select count(*)::int as applied from drizzle.__drizzle_migrations",
      );
      expect(prefixState.rows[0]?.applied).toBe(4);
      await migrate(drizzle(migratorClient), {
        migrationsFolder: "packages/database/migrations",
      });
    } finally {
      await migratorClient.end();
    }

    const grantClient = new pg.Client({
      connectionString: targetUrl.toString(),
    });
    await grantClient.connect();
    const reconcilerUrl = new URL(input);
    reconcilerUrl.pathname = `/${database}`;
    reconcilerUrl.username = migrator;
    reconcilerUrl.password = password;
    const migratorClientForReconciliation = new pg.Client({
      connectionString: reconcilerUrl.toString(),
      connectionTimeoutMillis: 3000,
    });
    await migratorClientForReconciliation.connect();
    try {
      await grantClient.query("ALTER SCHEMA public OWNER TO pg_database_owner");
      await grantClient.query(
        `ALTER SCHEMA drizzle OWNER TO ${pg.escapeIdentifier(migrator)}`,
      );
      const runtimeUrl = new URL(input);
      runtimeUrl.pathname = `/${database}`;
      runtimeUrl.username = runtime;
      runtimeUrl.password = password;
      const existingRuntimeSession = new pg.Client({
        connectionString: runtimeUrl.toString(),
      });
      await existingRuntimeSession.connect();
      existingRuntimeSession.on("error", () => {});
      const existingRuntimePid = await existingRuntimeSession.query(
        "select pg_backend_pid() as pid",
      );
      await grantClient.query(
        `ALTER ROLE ${pg.escapeIdentifier(runtime)} NOLOGIN`,
      );
      await expect(
        existingRuntimeSession.query("select 1"),
      ).resolves.toMatchObject({
        rowCount: 1,
      });
      const fencedRuntime = new pg.Client({
        connectionString: runtimeUrl.toString(),
        connectionTimeoutMillis: 1000,
      });
      await expect(fencedRuntime.connect()).rejects.toMatchObject({
        code: "28000",
      });
      await fencedRuntime.end().catch(() => {});
      await expect(
        grantClient.query("select pg_terminate_backend($1)", [
          existingRuntimePid.rows[0]?.pid,
        ]),
      ).resolves.toMatchObject({ rows: [{ pg_terminate_backend: true }] });
      await existingRuntimeSession.end().catch(() => {});
      const drained = await grantClient.query(
        "select count(*)::int as count from pg_stat_activity where datname=current_database() and usename=$1 and pid<>pg_backend_pid()",
        [runtime],
      );
      expect(drained.rows[0]?.count).toBe(0);

      const lockFunction = await grantClient.query(
        "select to_regprocedure('public.lock_active_application_user(uuid)') is not null as present",
      );
      expect(lockFunction.rows[0]?.present).toBe(true);
      const authorityRole = `home_os_f0_owner_${suffix}`;
      await grantClient.query(
        `CREATE ROLE ${pg.escapeIdentifier(authorityRole)} NOLOGIN NOINHERIT`,
      );
      await grantClient.query(`SET ROLE ${pg.escapeIdentifier(authorityRole)}`);
      await expect(
        grantClient.query(
          `GRANT EXECUTE ON FUNCTION public.lock_active_application_user(uuid) TO ${pg.escapeIdentifier(runtime)}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await grantClient.query("RESET ROLE");
      await grantClient.query(
        `DROP ROLE ${pg.escapeIdentifier(authorityRole)}`,
      );
      const driftOwner = `home_os_f0_drift_${suffix}`;
      await grantClient.query(
        `CREATE ROLE ${pg.escapeIdentifier(driftOwner)} NOLOGIN NOINHERIT`,
      );
      await grantClient.query(
        `ALTER FUNCTION public.lock_active_application_user(uuid) OWNER TO ${pg.escapeIdentifier(driftOwner)}`,
      );
      await expect(
        reconcileRolePrivileges(
          grantClient,
          migratorClientForReconciliation,
          { database, admin: "home_os_local", migrator, runtime },
          { migrator: true, runtime: false },
        ),
      ).rejects.toThrow(
        "migration-owner function grants (database-owner grants committed; safe to rerun) (SQLSTATE P0001)",
      );
      const partialFailureState = await grantClient.query(
        "select (select rolcanlogin from pg_roles where rolname=$1) as runtime_login, (select rolcanlogin from pg_roles where rolname=$2) as migrator_login, has_function_privilege($1,'public.lock_active_application_user(uuid)','EXECUTE') as runtime_execute",
        [runtime, migrator],
      );
      expect(partialFailureState.rows[0]).toEqual({
        runtime_login: false,
        migrator_login: true,
        runtime_execute: false,
      });
      await grantClient.query(
        `ALTER FUNCTION public.lock_active_application_user(uuid) OWNER TO ${pg.escapeIdentifier(migrator)}`,
      );
      await grantClient.query(`DROP ROLE ${pg.escapeIdentifier(driftOwner)}`);
      await grantClient.query(
        `REVOKE EXECUTE ON FUNCTION public.lock_active_application_user(uuid) FROM ${pg.escapeIdentifier(runtime)}`,
      );
      await expect(
        grantClient.query(
          "select has_function_privilege($1,'public.lock_active_application_user(uuid)','EXECUTE') as allowed",
          [runtime],
        ),
      ).resolves.toMatchObject({ rows: [{ allowed: false }] });
      await grantClient.query(
        "GRANT SELECT ON TABLE public.application_user TO PUBLIC",
      );
      await expect(
        reconcileRolePrivileges(
          grantClient,
          migratorClientForReconciliation,
          { database, admin: "home_os_local", migrator, runtime },
          { migrator: true, runtime: false },
        ),
      ).rejects.toThrow("database-owner grants (SQLSTATE P0001)");
      await grantClient.query(
        "REVOKE SELECT ON TABLE public.application_user FROM PUBLIC",
      );
      const failedReconcileLoginState = await grantClient.query(
        "select rolcanlogin from pg_roles where rolname=$1",
        [runtime],
      );
      expect(failedReconcileLoginState.rows[0]?.rolcanlogin).toBe(false);
      await expect(
        grantClient.query(
          "select has_function_privilege($1,'public.lock_active_application_user(uuid)','EXECUTE') as allowed",
          [runtime],
        ),
      ).resolves.toMatchObject({ rows: [{ allowed: false }] });
      await reconcileRolePrivileges(
        grantClient,
        migratorClientForReconciliation,
        { database, admin: "home_os_local", migrator, runtime },
        { migrator: true, runtime: false },
      );
      await expect(
        grantClient.query(
          "select has_function_privilege($1,'public.lock_active_application_user(uuid)','EXECUTE') as allowed",
          [runtime],
        ),
      ).resolves.toMatchObject({ rows: [{ allowed: true }] });
      const reconciledLoginState = await grantClient.query(
        "select (select rolcanlogin from pg_roles where rolname=$1) as runtime_login, (select rolcanlogin from pg_roles where rolname=$2) as migrator_login",
        [runtime, migrator],
      );
      expect(reconciledLoginState.rows[0]).toEqual({
        runtime_login: false,
        migrator_login: true,
      });
      await reconcileRolePrivileges(
        grantClient,
        migratorClientForReconciliation,
        { database, admin: "home_os_local", migrator, runtime },
        { migrator: true, runtime: false },
      );
      const idempotentLoginState = await grantClient.query(
        "select (select rolcanlogin from pg_roles where rolname=$1) as runtime_login, (select rolcanlogin from pg_roles where rolname=$2) as migrator_login",
        [runtime, migrator],
      );
      expect(idempotentLoginState.rows[0]).toEqual({
        runtime_login: false,
        migrator_login: true,
      });

      await enableProvisionedRoleLogins(grantClient, {
        database,
        admin: "home_os_local",
        migrator,
        runtime,
      });
      const runtimeClient = new pg.Client({
        connectionString: runtimeUrl.toString(),
        connectionTimeoutMillis: 3000,
      });
      await runtimeClient.connect();
      try {
        const authenticated = await runtimeClient.query(
          "select current_user as role, has_schema_privilege(current_user,'drizzle','USAGE') as history_usage",
        );
        expect(authenticated.rows[0]).toEqual({
          role: runtime,
          history_usage: false,
        });
      } finally {
        await runtimeClient.end();
      }
    } finally {
      await migratorClientForReconciliation.end();
      await grantClient.end();
    }

    await admin.query(
      `CREATE ROLE ${pg.escapeIdentifier(releaseReader)} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${pg.escapeLiteral(releaseReaderPassword)}`,
    );
    releaseReaderCreated = true;
    await admin.query(
      `GRANT CONNECT ON DATABASE ${pg.escapeIdentifier(database)} TO ${pg.escapeIdentifier(releaseReader)}`,
    );
    const historyGrant = new pg.Client({
      connectionString: targetUrl.toString(),
    });
    await historyGrant.connect();
    try {
      await historyGrant.query(
        `GRANT USAGE ON SCHEMA public TO ${pg.escapeIdentifier(releaseReader)}`,
      );
      await historyGrant.query(
        `GRANT USAGE ON SCHEMA drizzle TO ${pg.escapeIdentifier(releaseReader)}`,
      );
      await historyGrant.query(
        `GRANT SELECT ON TABLE drizzle.__drizzle_migrations TO ${pg.escapeIdentifier(releaseReader)}`,
      );
    } finally {
      await historyGrant.end();
    }

    const releaseReaderUrl = new URL(input);
    releaseReaderUrl.pathname = `/${database}`;
    releaseReaderUrl.username = releaseReader;
    releaseReaderUrl.password = releaseReaderPassword;
    const releaseReaderClient = new pg.Client({
      connectionString: releaseReaderUrl.toString(),
      connectionTimeoutMillis: 3000,
    });
    await releaseReaderClient.connect();
    try {
      const readerProbe = await releaseReaderClient.query(`
        select current_user as role,
               has_schema_privilege(current_user, namespace.oid, 'USAGE') as schema_usage,
               has_table_privilege(current_user, relation.oid, 'SELECT') as history_select
          from pg_namespace namespace
          join pg_class relation on relation.relnamespace = namespace.oid
         where namespace.nspname = 'drizzle'
           and relation.relname = '__drizzle_migrations'
      `);
      expect(readerProbe.rows[0]).toMatchObject({
        role: releaseReader,
        schema_usage: true,
        history_select: true,
      });
      await releaseReaderClient.query(
        "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const expectReaderPermissionDenied = async (query: string) => {
        await releaseReaderClient.query("SAVEPOINT reader_permission_probe");
        try {
          await expect(releaseReaderClient.query(query)).rejects.toMatchObject({
            code: "42501",
          });
        } finally {
          await releaseReaderClient.query(
            "ROLLBACK TO SAVEPOINT reader_permission_probe",
          );
          await releaseReaderClient.query(
            "RELEASE SAVEPOINT reader_permission_probe",
          );
        }
      };
      expect(await inspectReleaseReaderPrivileges(releaseReaderClient)).toEqual(
        {
          roleAttributes: true,
          noRoleMemberships: true,
          migrationHistoryReadable: true,
          migrationHistoryReadOnly: true,
          publicSchemaResolvable: true,
          noDatabaseCreate: true,
          noSchemaCreate: true,
          noBusinessTableAccess: true,
          noBusinessSequenceAccess: true,
          noBusinessFunctionExecution: true,
        },
      );
      await expect(
        verifyReleaseReaderPrivileges(releaseReaderClient),
      ).resolves.toBe(true);
      const artifacts = readBaselineArtifacts("packages/database/migrations");
      await expect(
        inspectMigrationHistory(releaseReaderClient, artifacts, migrator),
      ).resolves.toBe("UP_TO_DATE");
      await expect(
        releaseReaderClient.query(
          "select id, hash from drizzle.__drizzle_migrations order by id",
        ),
      ).resolves.toMatchObject({ rowCount: artifacts.entries.length });
      await releaseReaderClient.query("ROLLBACK");
      await releaseReaderClient.query("BEGIN");
      await expectReaderPermissionDenied(
        "select id from public.application_user",
      );
      await expectReaderPermissionDenied(
        "select public.lock_active_application_user('123e4567-e89b-42d3-a456-426614174000')",
      );
      await expectReaderPermissionDenied(
        "insert into drizzle.__drizzle_migrations (hash, created_at) values ('blocked', 1)",
      );
    } finally {
      await releaseReaderClient.query("ROLLBACK").catch(() => {});
      await releaseReaderClient.end();
    }

    const privilegeAdmin = new pg.Client({
      connectionString: targetUrl.toString(),
    });
    await privilegeAdmin.connect();
    try {
      await privilegeAdmin.query(
        "GRANT SELECT ON TABLE public.application_user TO PUBLIC",
      );
      const inheritedReader = new pg.Client({
        connectionString: releaseReaderUrl.toString(),
        connectionTimeoutMillis: 3000,
      });
      await inheritedReader.connect();
      try {
        const inheritedReport =
          await inspectReleaseReaderPrivileges(inheritedReader);
        expect(inheritedReport.noBusinessTableAccess).toBe(false);
        await expect(
          verifyReleaseReaderPrivileges(inheritedReader),
        ).resolves.toBe(false);
      } finally {
        await inheritedReader.end();
      }
    } finally {
      await privilegeAdmin.query(
        "REVOKE SELECT ON TABLE public.application_user FROM PUBLIC",
      );
      await privilegeAdmin.end();
    }

    const adminUrl = new URL(input);
    adminUrl.pathname = `/${database}`;
    const targetAgain = new pg.Client({
      connectionString: adminUrl.toString(),
    });
    await targetAgain.connect();
    try {
      await targetAgain.query("CREATE SCHEMA f0_migration_probe");
      await targetAgain.query(
        `CREATE TABLE public.f0_role_probe (id integer PRIMARY KEY)`,
      );
      await targetAgain.query(
        `CREATE TABLE drizzle.f0_default_privilege_probe (id integer PRIMARY KEY)`,
      );
      await targetAgain.query(
        `ALTER ROLE ${pg.escapeIdentifier(runtime)} CREATEDB`,
      );
      await expect(
        provisionRoles(targetAgain, {
          database,
          admin: "home_os_local",
          migrator,
          runtime,
        }),
      ).rejects.toThrow();
      const unsafeAttribute = await targetAgain.query(
        "select rolcreatedb from pg_roles where rolname = $1",
        [runtime],
      );
      expect(unsafeAttribute.rows[0]?.rolcreatedb).toBe(true);
      await targetAgain.query(
        `ALTER ROLE ${pg.escapeIdentifier(runtime)} NOCREATEDB`,
      );
      await provisionRoles(targetAgain, {
        database,
        admin: "home_os_local",
        migrator,
        runtime,
      });
      const reapplyStatus = await targetAgain.query(
        "select bool_and(rolcanlogin) as logins_preserved from pg_roles where rolname = any($1::text[])",
        [[migrator, runtime]],
      );
      expect(reapplyStatus.rows[0]?.logins_preserved).toBe(true);
      const identity = await targetAgain.query(
        `select current_database(), current_user,
                has_database_privilege($1, current_database(), 'CONNECT') as runtime_connect,
                has_database_privilege($1, current_database(), 'CREATE') as runtime_database_create,
                has_database_privilege($2, current_database(), 'CREATE') as migrator_schema_create,
                (select count(*) from pg_auth_members m join pg_roles member_role on member_role.oid = m.member
                  where member_role.rolname = any($3::text[])) as role_memberships,
                has_schema_privilege($1, 'public', 'USAGE') as runtime_public_usage,
                has_schema_privilege($1, 'public', 'CREATE') as runtime_public_create,
                has_schema_privilege($2, 'drizzle', 'CREATE') as migrator_history_create,
                has_schema_privilege($1, 'drizzle', 'USAGE') as runtime_history_usage,
                has_table_privilege($1, 'public.application_metadata', 'SELECT') as runtime_metadata_read,
                has_table_privilege($1, 'public.application_metadata', 'INSERT') as runtime_metadata_write,
                has_table_privilege($1, 'public.application_user', 'SELECT') as runtime_user_read,
                has_table_privilege($1, 'public.application_user', 'INSERT') as runtime_user_write,
                has_function_privilege($1, 'public.lock_active_application_user(uuid)', 'EXECUTE') as runtime_account_lock,
                not has_function_privilege($1, 'public.lock_household_command_state(uuid,uuid,uuid,text)', 'EXECUTE') as runtime_old_household_lock_denied,
                has_function_privilege($1, 'public.rename_selected_household(uuid,uuid,text,text)', 'EXECUTE') as runtime_household_rename,
                (select count(capability.oid)=5 and bool_and(has_function_privilege($1, capability.oid, 'EXECUTE'))
                   from unnest(array[
                     to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,uuid,text)'),
                     to_regprocedure('public.persist_household_name_from_core(uuid,uuid,text,text)'),
                     to_regprocedure('public.persist_household_selection_from_core(uuid,uuid,uuid)'),
                     to_regprocedure('public.persist_household_membership_role_from_core(uuid,uuid,uuid,uuid,integer,integer,text)'),
                     to_regprocedure('public.persist_household_membership_end_from_core(uuid,uuid,uuid,uuid,integer,integer,text,timestamptz)')
                   ]) as capability(oid)) as runtime_household_command_functions,
                has_function_privilege($1, 'public.enforce_household_membership_period_nonoverlap()', 'EXECUTE') as runtime_period_guard_execute,
                (select bool_and(has_function_privilege($1, p.oid, 'EXECUTE'))
                   from pg_proc p where p.proname = any(array[
                     'issue_household_invitation', 'list_household_invitations',
                     'revoke_household_invitation', 'claim_household_invitation',
                     'get_my_admission_requests', 'withdraw_admission_request',
                     'decide_household_admission', 'select_my_household',
                     'lock_household_admission_decision_from_core',
                     'persist_household_admission_decision_from_core',
                     'lock_household_invitation_issue_facts_from_core',
                     'persist_household_invitation_issue_from_core',
                     'lock_household_invitation_claim_facts_from_core',
                     'record_household_invitation_claim_failure_from_core',
                     'persist_household_invitation_transition_from_core',
                     'change_household_member_role', 'remove_household_member',
                     'leave_household_membership', 'propose_household_agreement',
                     'decide_household_agreement', 'withdraw_household_agreement_proposal',
                     'lock_household_agreement_proposal_facts_from_core',
                     'persist_household_agreement_proposal_from_core',
                     'lock_household_agreement_decision_facts_from_core',
                     'persist_household_agreement_decision_from_core',
                     'persist_household_agreement_withdrawal_from_core',
                     'list_my_household_agreements',
                     'lock_household_expense_registration_from_core',
                     'persist_household_expense_from_core',
                     'list_my_household_expenses',
                     'get_my_household_expense'
                   ])) as runtime_admission_functions,
                (select bool_and(p.prosecdef and p.proconfig = array['search_path=pg_catalog, pg_temp'])
                   from pg_proc p where p.proname = any(array[
                     'issue_household_invitation', 'list_household_invitations',
                     'revoke_household_invitation', 'claim_household_invitation',
                     'get_my_admission_requests', 'withdraw_admission_request',
                     'decide_household_admission', 'select_my_household',
                     'change_household_member_role', 'remove_household_member',
                     'leave_household_membership', 'propose_household_agreement',
                     'decide_household_agreement', 'withdraw_household_agreement_proposal',
                     'lock_household_agreement_proposal_facts_from_core',
                     'persist_household_agreement_proposal_from_core',
                     'lock_household_agreement_decision_facts_from_core',
                     'persist_household_agreement_decision_from_core',
                     'persist_household_agreement_withdrawal_from_core',
                     'list_my_household_agreements',
                     'lock_household_expense_registration_from_core',
                     'persist_household_expense_from_core',
                     'list_my_household_expenses',
                     'get_my_household_expense'
                     ,'lock_household_admission_decision_from_core',
                     'persist_household_admission_decision_from_core'
                     ,'lock_household_invitation_issue_facts_from_core',
                     'persist_household_invitation_issue_from_core',
                     'lock_household_invitation_claim_facts_from_core',
                     'record_household_invitation_claim_failure_from_core',
                     'persist_household_invitation_transition_from_core'
                     ,'lock_household_command_state', 'persist_household_name_from_core',
                     'persist_household_selection_from_core', 'persist_household_membership_role_from_core',
                     'persist_household_membership_end_from_core'
                   ])) as hardened_admission_functions,
                (select bool_or(acl.grantee = 0 and acl.privilege_type = 'EXECUTE')
                   from pg_proc p
                   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
                  where p.proname = any(array[
                    'issue_household_invitation', 'list_household_invitations',
                    'revoke_household_invitation', 'claim_household_invitation',
                    'get_my_admission_requests', 'withdraw_admission_request',
                    'decide_household_admission', 'select_my_household',
                    'change_household_member_role', 'remove_household_member',
                    'leave_household_membership', 'propose_household_agreement',
                    'decide_household_agreement', 'withdraw_household_agreement_proposal',
                    'lock_household_agreement_proposal_facts_from_core',
                    'persist_household_agreement_proposal_from_core',
                    'lock_household_agreement_decision_facts_from_core',
                    'persist_household_agreement_decision_from_core',
                    'persist_household_agreement_withdrawal_from_core',
                    'list_my_household_agreements',
                    'lock_household_expense_registration_from_core',
                    'persist_household_expense_from_core',
                    'list_my_household_expenses',
                    'get_my_household_expense'
                    ,'lock_household_admission_decision_from_core',
                    'persist_household_admission_decision_from_core'
                    ,'lock_household_invitation_issue_facts_from_core',
                    'persist_household_invitation_issue_from_core',
                    'lock_household_invitation_claim_facts_from_core',
                    'record_household_invitation_claim_failure_from_core',
                    'persist_household_invitation_transition_from_core'
                    ,'lock_household_command_state', 'persist_household_name_from_core',
                    'persist_household_selection_from_core', 'persist_household_membership_role_from_core',
                    'persist_household_membership_end_from_core'
                  ])) as public_admission_execute,
                has_table_privilege($1, 'public.household_invitation', 'SELECT') as runtime_invitation_read,
                has_table_privilege($1, 'public.household_invitation', 'INSERT') as runtime_invitation_insert,
                has_table_privilege($1, 'public.household_invitation', 'UPDATE') as runtime_invitation_update,
                has_table_privilege($1, 'public.household_claim_attempt', 'SELECT') as runtime_attempt_read,
                has_table_privilege($1, 'public.household_claim_attempt', 'INSERT') as runtime_attempt_insert,
                (select bool_or(has_table_privilege($1, format('public.%I', table_name), 'SELECT')
                             or has_table_privilege($1, format('public.%I', table_name), 'INSERT')
                             or has_table_privilege($1, format('public.%I', table_name), 'UPDATE')
                             or has_table_privilege($1, format('public.%I', table_name), 'DELETE'))
                   from unnest(array['household_agreement','household_agreement_version','household_agreement_participant','household_expense','household_expense_allocation']) as table_name) as runtime_agreement_table_access,
                exists (
                  select 1 from pg_proc p
                  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
                  where p.oid = 'public.lock_active_application_user(uuid)'::regprocedure
                    and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
                ) as public_account_lock,
                exists (
                  select 1 from pg_proc p
                  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
                  where p.oid = 'public.rename_selected_household(uuid,uuid,text,text)'::regprocedure
                    and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
                ) as public_household_rename,
                has_table_privilege($1, 'public.household', 'SELECT') as runtime_household_read,
                has_table_privilege($1, 'public.household', 'INSERT') as runtime_household_insert,
                has_table_privilege($1, 'public.household', 'UPDATE') as runtime_household_update,
                has_table_privilege($1, 'public.household_membership', 'SELECT') as runtime_membership_read,
                has_table_privilege($1, 'public.household_membership', 'INSERT') as runtime_membership_insert,
                has_table_privilege($1, 'public.household_membership', 'UPDATE') as runtime_membership_update,
                has_table_privilege($1, 'public.household_onboarding', 'SELECT') as runtime_onboarding_read,
                has_table_privilege($1, 'public.household_onboarding', 'INSERT') as runtime_onboarding_insert,
                has_table_privilege($1, 'public.household_onboarding', 'UPDATE') as runtime_onboarding_update,
                has_table_privilege($1, 'drizzle.__drizzle_migrations', 'SELECT') as runtime_history_read,
                has_table_privilege($1, 'drizzle.__drizzle_migrations', 'INSERT') as runtime_history_write`,
        [runtime, migrator, [runtime, migrator]],
      );
      expect(identity.rows[0]).toMatchObject({
        current_database: database,
        current_user: "home_os_local",
        runtime_connect: true,
        runtime_database_create: false,
        migrator_schema_create: true,
        role_memberships: "0",
        runtime_public_usage: true,
        runtime_public_create: false,
        migrator_history_create: true,
        runtime_history_usage: false,
        runtime_metadata_read: true,
        runtime_metadata_write: false,
        runtime_user_read: true,
        runtime_user_write: false,
        runtime_account_lock: true,
        runtime_old_household_lock_denied: true,
        runtime_household_rename: true,
        runtime_household_command_functions: true,
        runtime_period_guard_execute: false,
        runtime_admission_functions: true,
        hardened_admission_functions: true,
        public_admission_execute: false,
        runtime_invitation_read: false,
        runtime_invitation_insert: false,
        runtime_invitation_update: false,
        runtime_attempt_read: false,
        runtime_attempt_insert: false,
        runtime_agreement_table_access: false,
        public_account_lock: false,
        public_household_rename: false,
        runtime_household_read: true,
        runtime_household_insert: true,
        runtime_household_update: false,
        runtime_membership_read: true,
        runtime_membership_insert: true,
        runtime_membership_update: false,
        runtime_onboarding_read: true,
        runtime_onboarding_insert: true,
        runtime_onboarding_update: false,
        runtime_history_read: false,
        runtime_history_write: false,
      });

      const migrationOwner = await targetAgain.query(
        `select pg_get_userbyid(c.relowner) as owner
           from pg_class c
          where c.oid = 'drizzle.__drizzle_migrations'::regclass`,
      );
      expect(migrationOwner.rows[0]?.owner).toBe(migrator);
      const lockFunction = await targetAgain.query(
        `select pg_get_userbyid(p.proowner) as owner,
                p.prosecdef as security_definer,
                p.proconfig as settings
           from pg_proc p
          where p.oid = 'public.lock_active_application_user(uuid)'::regprocedure`,
      );
      expect(lockFunction.rows[0]).toMatchObject({
        owner: migrator,
        security_definer: true,
        settings: ["search_path=pg_catalog, pg_temp"],
      });
      const renameFunction = await targetAgain.query(
        `select pg_get_userbyid(p.proowner) as owner,
                p.prosecdef as security_definer,
                p.proconfig as settings
           from pg_proc p
          where p.oid = 'public.rename_selected_household(uuid,uuid,text,text)'::regprocedure`,
      );
      expect(renameFunction.rows[0]).toMatchObject({
        owner: migrator,
        security_definer: true,
        settings: ["search_path=pg_catalog, pg_temp"],
      });
      const periodGuard = await targetAgain.query(
        `select pg_get_userbyid(p.proowner) as owner,
                p.prosecdef as security_definer,
                p.proconfig as settings,
                exists (
                  select 1 from lateral aclexplode(coalesce(
                    p.proacl, acldefault('f', p.proowner)
                  )) acl
                   where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
                ) as public_execute
           from pg_proc p
          where p.oid = 'public.enforce_household_membership_period_nonoverlap()'::regprocedure`,
      );
      expect(periodGuard.rows[0]).toMatchObject({
        owner: migrator,
        security_definer: false,
        settings: ["search_path=pg_catalog, pg_temp"],
        public_execute: false,
      });

      const roleAttrs = await targetAgain.query(
        `select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
                rolcreaterole, rolreplication, rolbypassrls
           from pg_roles where rolname = any($1::text[]) order by rolname`,
        [[migrator, runtime]],
      );
      expect(roleAttrs.rows).toHaveLength(2);
      for (const role of roleAttrs.rows) {
        expect(role).toMatchObject({
          rolcanlogin: true,
          rolinherit: false,
          rolsuper: false,
          rolcreatedb: false,
          rolcreaterole: false,
          rolreplication: false,
          rolbypassrls: false,
        });
      }

      const runtimeUrl = new URL(input);
      runtimeUrl.pathname = `/${database}`;
      runtimeUrl.username = runtime;
      runtimeUrl.password = password;
      const runtimeClient = new pg.Client({
        connectionString: runtimeUrl.toString(),
      });
      await runtimeClient.connect();
      try {
        await expect(
          runtimeClient.query(`
            select has_schema_privilege(current_user, namespace.oid, 'USAGE') as history_usage,
                   coalesce(has_table_privilege(current_user, relation.oid, 'SELECT'), false) as history_read
              from pg_namespace namespace
              left join pg_class relation
                on relation.relnamespace = namespace.oid
               and relation.relname = '__drizzle_migrations'
             where namespace.nspname = 'drizzle'
          `),
        ).resolves.toMatchObject({
          rows: [{ history_usage: false, history_read: false }],
        });
        await targetAgain.query(
          "insert into public.application_user (id, identity_subject) values ('123e4567-e89b-42d3-a456-426614174000', 'user_household_role_test')",
        );
        await runtimeClient.query(
          "insert into public.household (id, name) values ('123e4567-e89b-42d3-a456-426614174001', 'Role test household')",
        );
        await runtimeClient.query(
          "insert into public.household_membership (household_id, application_user_id, role, creation_request_key, is_selected) values ('123e4567-e89b-42d3-a456-426614174001', '123e4567-e89b-42d3-a456-426614174000', 'administrator', 'role-test-request', true)",
        );
        await runtimeClient.query(
          "insert into public.household_onboarding (application_user_id, household_id, request_key, household_name) values ('123e4567-e89b-42d3-a456-426614174000', '123e4567-e89b-42d3-a456-426614174001', 'role-test-request', 'Role test household')",
        );
        await expect(
          runtimeClient.query(
            `select * from public.rename_selected_household(
              '123e4567-e89b-42d3-a456-426614174000',
              '123e4567-e89b-42d3-a456-426614174001',
              'Role test household',
              'Renamed role test household'
            )`,
          ),
        ).resolves.toMatchObject({
          rows: [
            { outcome: "updated", current_name: "Renamed role test household" },
          ],
        });
        await expect(
          runtimeClient.query(
            `select * from public.rename_selected_household(
              '123e4567-e89b-42d3-a456-426614174000',
              '123e4567-e89b-42d3-a456-426614174001',
              'Role test household',
              'Renamed role test household'
            )`,
          ),
        ).resolves.toMatchObject({
          rows: [
            {
              outcome: "unchanged",
              current_name: "Renamed role test household",
            },
          ],
        });
        await runtimeClient.query(
          "insert into public.household (id, name) values ('123e4567-e89b-42d3-a456-426614174002', 'Second role test household')",
        );
        await runtimeClient.query(
          "insert into public.household_membership (household_id, application_user_id, role, is_selected) values ('123e4567-e89b-42d3-a456-426614174002', '123e4567-e89b-42d3-a456-426614174000', 'administrator', false)",
        );
        await expect(
          runtimeClient.query(
            "select * from public.select_my_household('123e4567-e89b-42d3-a456-426614174000', '123e4567-e89b-42d3-a456-426614174002')",
          ),
        ).resolves.toMatchObject({
          rows: [
            {
              outcome: "selected",
              household_id: "123e4567-e89b-42d3-a456-426614174002",
            },
          ],
        });
        await expect(
          runtimeClient.query(
            `select * from public.rename_selected_household(
              '123e4567-e89b-42d3-a456-426614174000',
              '123e4567-e89b-42d3-a456-426614174001',
              'Renamed role test household',
              'A stale form must not rename this household'
            )`,
          ),
        ).resolves.toMatchObject({ rows: [{ outcome: "not-selected" }] });
        await expect(
          runtimeClient.query(
            "select name from public.household where id = '123e4567-e89b-42d3-a456-426614174001'",
          ),
        ).resolves.toMatchObject({
          rows: [{ name: "Renamed role test household" }],
        });
        await expect(
          runtimeClient.query(
            "select * from public.select_my_household('123e4567-e89b-42d3-a456-426614174000', '123e4567-e89b-42d3-a456-426614174001')",
          ),
        ).resolves.toMatchObject({ rows: [{ outcome: "selected" }] });
        await expect(
          runtimeClient.query(
            "select household_name from public.household_onboarding where application_user_id = '123e4567-e89b-42d3-a456-426614174000'",
          ),
        ).resolves.toMatchObject({
          rows: [{ household_name: "Role test household" }],
        });
        await expect(
          runtimeClient.query(
            "select id from public.application_user where id = '123e4567-e89b-42d3-a456-426614174000' for share",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "select public.lock_active_application_user('123e4567-e89b-42d3-a456-426614174000')",
          ),
        ).resolves.toMatchObject({
          rows: [{ lock_active_application_user: true }],
        });
        await expect(
          runtimeClient.query(
            "update public.household set name = 'Changed' where id = '123e4567-e89b-42d3-a456-426614174001'",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "delete from public.household_membership where household_id = '123e4567-e89b-42d3-a456-426614174001'",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "update public.household_onboarding set request_key = 'changed' where application_user_id = '123e4567-e89b-42d3-a456-426614174000'",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "select count(*) from public.application_metadata",
          ),
        ).resolves.toMatchObject({ rows: [{ count: "0" }] });
        await expect(
          runtimeClient.query("select count(*) from public.application_user"),
        ).resolves.toMatchObject({ rows: [{ count: "1" }] });
        await expect(
          runtimeClient.query("select * from drizzle.__drizzle_migrations"),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "insert into public.application_metadata values ('x', 1)",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "insert into public.application_user (identity_subject) values ('user_test')",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query("create table public.f0_forbidden (id integer)"),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query("create role f0_forbidden_role"),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(`set role ${pg.escapeIdentifier(migrator)}`),
        ).rejects.toMatchObject({
          code: "42501",
        });
        await expect(
          runtimeClient.query("select * from public.f0_role_probe"),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          runtimeClient.query(
            "select * from drizzle.f0_default_privilege_probe",
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await verifyAdmissionFacts(targetAgain, runtimeClient);
        await verifyAgreementCapabilities(targetAgain, runtimeClient);
      } finally {
        await runtimeClient.end();
      }
    } finally {
      await targetAgain.end();
    }
  } finally {
    if (databaseCreated) {
      await admin.query(
        `select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`,
        [database],
      );
      await admin.query(`DROP DATABASE ${pg.escapeIdentifier(database)}`);
    }
    if (rolesCreated) {
      await admin.query(`DROP ROLE IF EXISTS ${pg.escapeIdentifier(runtime)}`);
      await admin.query(`DROP ROLE IF EXISTS ${pg.escapeIdentifier(migrator)}`);
    }
    if (releaseReaderCreated)
      await admin.query(
        `DROP ROLE IF EXISTS ${pg.escapeIdentifier(releaseReader)}`,
      );
    rmSync(prefixFolder, { recursive: true, force: true });
    await admin.end();
  }
}, 60000);

async function verifyAgreementCapabilities(
  admin: pg.Client,
  runtime: pg.Client,
) {
  const actor = randomUUID(),
    peer = randomUUID(),
    outsider = randomUUID(),
    none = randomUUID(),
    home = randomUUID(),
    other = randomUUID(),
    a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    root = randomUUID(),
    version = randomUUID();
  await admin.query(
    `insert into application_user(id,identity_subject,active)
 select id,id::text,true from unnest($1::uuid[]) as users(id)`,
    [[actor, peer, outsider, none]],
  );
  await admin.query(
    "insert into household(id,name) values ($1,'Agreement home'),($2,'Other home')",
    [home, other],
  );
  await admin.query(
    `insert into household_membership(id,household_id,application_user_id,role,is_selected)
 values ($1,$4,$6,'administrator',true),($2,$4,$7,'member',true),($3,$5,$8,'administrator',true)`,
    [a, b, c, home, other, actor, peer, outsider],
  );
  const propose = (sequence: number) =>
    runtime.query(
      "select persist_household_agreement_proposal_from_core($1,$2,$3,$4,null,$5,clock_timestamp(),$6) as accepted",
      [
        actor,
        home,
        root,
        version,
        sequence,
        JSON.stringify([
          {
            membershipId: a,
            applicationUserId: actor,
            weightBasisPoints: 5000,
          },
          { membershipId: b, applicationUserId: peer, weightBasisPoints: 5000 },
        ]),
      ],
    );
  expect((await propose(2)).rows[0].accepted).toBe(false);
  // Separate autocommit connection observes any surviving writes.
  for (const table of [
    "household_agreement",
    "household_agreement_version",
    "household_agreement_participant",
  ])
    expect
      .soft(
        (
          await admin.query(
            `select 1 from ${table} where ${table === "household_agreement" ? "id" : "agreement_id"}=$1`,
            [root],
          )
        ).rows,
      )
      .toEqual([]);
  expect((await propose(1)).rows[0].accepted).toBe(true);
  const confirm = await runtime.query(
    "select persist_household_agreement_decision_from_core($1,$2,'proposed',$3,'confirmed',clock_timestamp()+interval '1 minute','proposed',null,null,null,null) as accepted",
    [actor, version, a],
  );
  expect(confirm.rows[0].accepted).toBe(true);
  expect
    .soft(
      (
        await runtime.query(
          "select persist_household_agreement_withdrawal_from_core($1,$2,$3,'proposed',clock_timestamp()) as accepted",
          [peer, version, b],
        )
      ).rows[0].accepted,
    )
    .toBe(false);
  const denied = async (user: string, ids = [a, b], decision = true) => {
    const result = await runtime.query(
      "select lock_household_agreement_proposal_facts_from_core($1,$2,$3) as proposal, lock_household_agreement_decision_facts_from_core($1,$4) as decision",
      [user, home, ids, version],
    );
    const row = result.rows[0];
    expect
      .soft(row.proposal)
      .toMatchObject({ agreement: null, memberships: [] });
    if (decision)
      expect
        .soft(row.decision)
        .toMatchObject({ agreement: null, memberships: [] });
  };
  const authorized = await runtime.query(
    "select lock_household_agreement_decision_facts_from_core($1,$2) as facts",
    [actor, version],
  );
  expect(authorized.rows[0].facts.memberships).toHaveLength(2);
  expect(authorized.rows[0].facts.agreement.versions).toHaveLength(1);
  await denied(outsider);
  await denied(none);
  const excluded = randomUUID();
  await admin.query(
    "insert into household_membership(id,household_id,application_user_id,role,is_selected) values ($1,$2,$3,'member',true)",
    [excluded, home, none],
  );
  await denied(none, [excluded, a]);
  const scoped = await runtime.query(
    "select lock_household_agreement_proposal_facts_from_core($1,$2,$3) as actual, lock_household_agreement_proposal_facts_from_core($1,$2,$4) as unknown",
    [none, home, [excluded, a], [excluded, randomUUID()]],
  );
  expect(scoped.rows[0].actual).toEqual(scoped.rows[0].unknown);
  await denied(actor, [a, c], false);
  await admin.query("update application_user set active=false where id=$1", [
    peer,
  ]);
  await denied(peer);
  await admin.query("update application_user set active=true where id=$1", [
    peer,
  ]);
  await admin.query(
    "update household_membership set is_selected=false where id=$1",
    [b],
  );
  await admin.query(
    "insert into household_membership(household_id,application_user_id,role,is_selected) values ($1,$2,'member',true)",
    [other, peer],
  );
  await denied(peer);
  expect(
    (
      await admin.query(
        "select remove_household_member($1,$2,$3,$4,1,1,clock_timestamp()) as outcome",
        [actor, home, peer, b],
      )
    ).rows[0].outcome,
  ).toBe("removed");
  await denied(peer);
  await admin.query(
    "update household_membership set is_selected=false where household_id=$1 and application_user_id=$2",
    [other, peer],
  );
  await admin.query(
    "insert into household_membership(household_id,application_user_id,role,is_selected) values ($1,$2,'member',true)",
    [home, peer],
  );
  await denied(peer);
}

async function verifyAdmissionFacts(admin: pg.Client, runtime: pg.Client) {
  const issuer = randomUUID();
  const claimant = randomUUID();
  const outsider = randomUUID();
  const household = randomUUID();
  const other = randomUUID();
  const invitation = randomUUID();
  const request = randomUUID();
  await admin.query(
    `insert into application_user(id,identity_subject,active)
      values ($1,'facts-issuer',true),($2,'facts-claimant',true),($3,'facts-outsider',true)`,
    [issuer, claimant, outsider],
  );
  await admin.query(
    "insert into household(id,name) values ($1,'First'),($2,'Second')",
    [household, other],
  );
  await admin.query(
    `insert into household_membership(household_id,application_user_id,role,is_selected)
      values ($1,$3,'administrator',true),($2,$3,'administrator',false),
             ($2,$4,'member',true),($1,$5,'member',true)`,
    [household, other, issuer, claimant, outsider],
  );
  await admin.query(
    `insert into household_invitation(id,household_id,issuer_user_id,issue_request_key,
      secret_digest,state,issued_at,expires_at,claimant_user_id,claimed_at)
      values ($1,$2,$3,$4,repeat('a',64),'claimed',now(),now()+interval '48 hours',$5,now())`,
    [invitation, household, issuer, request, claimant],
  );
  async function decision(actor: string) {
    const result = await runtime.query(
      "select public.lock_household_admission_decision_from_core($1,$2) as facts",
      [actor, invitation],
    );
    return result.rows[0].facts;
  }
  async function replay(target: string) {
    const result = await runtime.query(
      "select public.lock_household_invitation_issue_facts_from_core($1,$2,$3) as facts",
      [issuer, target, request],
    );
    return result.rows[0].facts.replay;
  }
  const denied = {
    invitation: null,
    administratorMembership: null,
    applicantActive: false,
    applicantMemberships: [],
    staleFacts: false,
  };
  expect
    .soft(await decision(outsider))
    .toMatchObject({ ...denied, actorActive: true });
  expect(await decision(claimant)).toMatchObject({
    applicantMemberships: [],
    invitation: { id: invitation },
  });
  expect(await decision(issuer)).toMatchObject({
    invitation: { id: invitation },
    administratorMembership: { applicationUserId: issuer },
    applicantMemberships: [{ householdId: other, selected: true }],
  });
  expect(await replay(household)).toMatchObject({ id: invitation });
  await runtime.query("select public.select_my_household($1,$2)", [
    issuer,
    other,
  ]);
  expect.soft(await replay(other)).toBeNull();
  expect.soft(await replay(household)).toBeNull();
  expect(await decision(issuer)).toMatchObject({
    invitation: { id: invitation },
  });
  await runtime.query("select public.withdraw_admission_request($1,$2,now())", [
    claimant,
    invitation,
  ]);
  expect(await decision(issuer)).toMatchObject({
    invitation: { state: "withdrawn" },
    applicantMemberships: [],
  });
  await admin.query("update application_user set active=false where id=$1", [
    issuer,
  ]);
  expect
    .soft(await decision(issuer))
    .toMatchObject({ ...denied, actorActive: false });
}
