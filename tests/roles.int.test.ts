import { randomBytes, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  enableProvisionedRoleLogins,
  provisionRoles,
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
  const password = randomBytes(32).toString("hex");
  const admin = new pg.Client({ connectionString: input });
  let databaseCreated = false;
  let rolesCreated = false;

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
      await migrate(drizzle(migratorClient), {
        migrationsFolder: "packages/database/migrations",
      });
      await migratorClient.query("CREATE SCHEMA f0_migration_probe");
      await migratorClient.query(
        `CREATE TABLE public.f0_role_probe (id integer PRIMARY KEY)`,
      );
      await migratorClient.query(
        `CREATE TABLE drizzle.f0_default_privilege_probe (id integer PRIMARY KEY)`,
      );
    } finally {
      await migratorClient.end();
    }

    const grantClient = new pg.Client({
      connectionString: targetUrl.toString(),
    });
    await grantClient.connect();
    try {
      await provisionRoles(grantClient, {
        database,
        admin: "home_os_local",
        migrator,
        runtime,
      });
    } finally {
      await grantClient.end();
    }

    const adminUrl = new URL(input);
    adminUrl.pathname = `/${database}`;
    const targetAgain = new pg.Client({
      connectionString: adminUrl.toString(),
    });
    await targetAgain.connect();
    try {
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
        runtime_history_read: false,
        runtime_history_write: false,
      });

      const migrationOwner = await targetAgain.query(
        `select pg_get_userbyid(c.relowner) as owner
           from pg_class c
          where c.oid = 'drizzle.__drizzle_migrations'::regclass`,
      );
      expect(migrationOwner.rows[0]?.owner).toBe(migrator);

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
          runtimeClient.query(
            "select count(*) from public.application_metadata",
          ),
        ).resolves.toMatchObject({ rows: [{ count: "0" }] });
        await expect(
          runtimeClient.query("select count(*) from public.application_user"),
        ).resolves.toMatchObject({ rows: [{ count: "0" }] });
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
    await admin.end();
  }
}, 60000);
