import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, it } from "vitest";
import { HouseholdWorkerE2eDatabase } from "../tooling/clerk/household-worker-e2e";

const testAdminUrl = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !testAdminUrl ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    testAdminUrl,
  )
)
  throw new Error("A dedicated local PostgreSQL 18 test database is required");

it("isolates migrations, identities and runtime grants and drops only its marked database", async () => {
  const runId = randomUUID().replaceAll("-", "");
  const adminUrl = new URL(testAdminUrl);
  adminUrl.pathname = "/home_os_local";
  const subject = `user_clerk_worker_lifecycle_${runId}`;
  const disposable = new HouseholdWorkerE2eDatabase(
    runId,
    adminUrl.toString(),
    [subject],
  );
  let runtime: pg.Client | undefined;
  try {
    await disposable.prepare();
    runtime = new pg.Client({
      connectionString: disposable.runtimeConnectionString,
      connectionTimeoutMillis: 5000,
    });
    await runtime.connect();

    const accepted = await runtime.query<{
      database: string;
      role: string;
      user_rows: string;
      household_select: boolean;
      household_insert: boolean;
      household_update: boolean;
      household_delete: boolean;
      public_create: boolean;
      history_usage: boolean;
      history_select: boolean;
    }>(`
      select current_database() as database, current_user as role,
        (select count(*)::text from application_user) as user_rows,
        has_table_privilege(current_user,'public.household','SELECT') as household_select,
        has_table_privilege(current_user,'public.household','INSERT') as household_insert,
        has_table_privilege(current_user,'public.household','UPDATE') as household_update,
        has_table_privilege(current_user,'public.household','DELETE') as household_delete,
        has_schema_privilege(current_user,'public','CREATE') as public_create,
        has_schema_privilege(current_user,'drizzle','USAGE') as history_usage,
        (select has_table_privilege(current_user,c.oid,'SELECT')
           from pg_class c join pg_namespace n on n.oid=c.relnamespace
          where n.nspname='drizzle' and c.relname='__drizzle_migrations') as history_select
    `);
    expect(accepted.rows).toEqual([
      {
        database: disposable.databaseName,
        role: disposable.roleTarget.runtime,
        user_rows: "1",
        household_select: true,
        household_insert: true,
        household_update: false,
        household_delete: false,
        public_create: false,
        history_usage: false,
        history_select: false,
      },
    ]);

    const admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    try {
      await admin.query(
        `comment on database ${pg.escapeIdentifier(disposable.databaseName)} is 'unrecognized-owner-marker'`,
      );
      await expect(disposable.close()).rejects.toThrow(
        "E2E teardown refused an unverified database target",
      );
      const preserved = await admin.query(
        "select 1 from pg_database where datname = $1",
        [disposable.databaseName],
      );
      expect(preserved.rows).toHaveLength(1);
      await admin.query(
        `comment on database ${pg.escapeIdentifier(disposable.databaseName)} is '${disposable.marker}'`,
      );
    } finally {
      await admin.end();
    }
  } finally {
    await runtime?.end().catch(() => {});
    await disposable.close();
  }

  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const database = await admin.query(
      "select 1 from pg_database where datname = $1",
      [disposable.databaseName],
    );
    const roles = await admin.query(
      "select rolname from pg_roles where rolname = any($1::text[])",
      [[disposable.roleTarget.migrator, disposable.roleTarget.runtime]],
    );
    expect(database.rows).toEqual([]);
    expect(roles.rows).toEqual([]);
  } finally {
    await admin.end();
  }
}, 90000);

it("refuses a pre-existing database name and leaves it untouched", async () => {
  const runId = randomUUID().replaceAll("-", "");
  const adminUrl = new URL(testAdminUrl);
  adminUrl.pathname = "/home_os_local";
  const databaseName = `home_os_migration_${runId}`;
  const disposable = new HouseholdWorkerE2eDatabase(
    runId,
    adminUrl.toString(),
    [],
  );
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`create database ${pg.escapeIdentifier(databaseName)}`);
    await expect(disposable.prepare()).rejects.toThrow(
      "Refusing to reuse a pre-existing E2E database",
    );
    await disposable.close();
    const preserved = await admin.query(
      "select 1 from pg_database where datname = $1",
      [databaseName],
    );
    expect(preserved.rows).toHaveLength(1);
  } finally {
    await admin.query(
      `drop database if exists ${pg.escapeIdentifier(databaseName)}`,
    );
    await admin.end();
  }
}, 30000);
