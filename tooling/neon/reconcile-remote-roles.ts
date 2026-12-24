import { spawnSync } from "node:child_process";
import pg from "pg";
import {
  acquireMigrationLock,
  inspectMigrationHistory,
  readBaselineArtifacts,
  releaseMigrationLock,
} from "../../packages/database/src/migration-safety";
import { loadConfig } from "../cloudflare/config.mjs";
import { reconcileRolePrivileges } from "./roles.mjs";
import {
  orgId,
  projectId,
  validateConnectionTarget,
  validateMigratorConnectionTarget,
} from "./target.mjs";

const target = {
  database: "neondb",
  admin: "neondb_owner",
  migrator: "home_os_migrator",
  runtime: "home_os_runtime",
} as const;
const expectedLoginState = { migrator: true, runtime: false } as const;

function neonJson(
  config: NodeJS.ProcessEnv | Record<string, string | undefined>,
  args: string[],
) {
  const result = spawnSync(
    "pnpm",
    ["exec", "neon", ...args, "--output", "json", "--no-analytics"],
    {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, NEON_API_KEY: config.NEON_API_KEY },
    },
  );
  if (result.error || result.status !== 0)
    throw new Error("Neon target identity could not be verified");
  try {
    return JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new Error("Neon returned an unexpected target response");
  }
}

function list(value: unknown, key: string): Record<string, unknown>[] {
  const entries = Array.isArray(value)
    ? value
    : (value as Record<string, unknown> | undefined)?.[key];
  if (!Array.isArray(entries))
    throw new Error("Neon target inventory is incomplete");
  return entries as Record<string, unknown>[];
}

async function main(): Promise<void> {
  if (process.env.TARGET !== "production" || process.env.APPLY !== "yes")
    throw new Error("Role reconciliation requires TARGET=production APPLY=yes");

  const config = loadConfig("envs/.env.prod", { overlayEnvironment: true });
  const ownerUrl = config.HOME_OS_OWNER_DATABASE_URL?.trim();
  const migratorUrl = config.HOME_OS_ADMIN_DATABASE_URL?.trim();
  if (
    !config.NEON_API_KEY?.trim() ||
    !ownerUrl ||
    !migratorUrl ||
    (config.NEON_PROJECT_ID && config.NEON_PROJECT_ID !== projectId) ||
    !validateConnectionTarget(ownerUrl) ||
    !validateMigratorConnectionTarget(migratorUrl) ||
    new URL(ownerUrl).hostname !== new URL(migratorUrl).hostname
  )
    throw new Error("Production Neon reconciliation configuration is invalid");

  const projectResponse = neonJson(config, ["projects", "get", projectId]);
  const project = (projectResponse.project ?? projectResponse) as Record<
    string,
    unknown
  >;
  if (
    project.id !== projectId ||
    project.org_id !== orgId ||
    Number(project.pg_version) !== 18
  )
    throw new Error("Neon project identity or PostgreSQL version mismatch");

  const branchResponse = neonJson(config, [
    "branches",
    "get",
    "production",
    "--project-id",
    projectId,
  ]);
  const branch = (branchResponse.branch ?? branchResponse) as Record<
    string,
    unknown
  >;
  if (branch.name !== "production" || typeof branch.id !== "string")
    throw new Error("Neon production branch identity mismatch");

  const endpointResponse = neonJson(config, [
    "api",
    `/projects/${projectId}/endpoints`,
  ]);
  const endpoints = list(endpointResponse, "endpoints");
  const ownerHost = new URL(ownerUrl).hostname;
  if (
    !endpoints.some(
      (endpoint) =>
        endpoint.host === ownerHost &&
        endpoint.branch_id === branch.id &&
        endpoint.type === "read_write",
    )
  )
    throw new Error(
      "Neon administrative endpoint is not attached to the production branch",
    );

  const ownerClient = new pg.Client({
    connectionString: ownerUrl,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    query_timeout: 20_000,
    application_name: "home-os-post-migration-role-reconciliation",
  });
  const migratorClient = new pg.Client({
    connectionString: migratorUrl,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    query_timeout: 20_000,
    application_name: "home-os-post-migration-role-reconciliation-migrator",
  });
  let migrationLocked = false;
  let operationError: unknown;
  try {
    await ownerClient.connect();
    await migratorClient.connect();
    if (
      ownerClient.connection.stream.encrypted !== true ||
      ownerClient.connection.stream.authorized !== true ||
      migratorClient.connection.stream.encrypted !== true ||
      migratorClient.connection.stream.authorized !== true
    )
      throw new Error("Neon TLS certificate validation failed");

    await acquireMigrationLock(ownerClient);
    migrationLocked = true;

    await ownerClient.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const identity = await ownerClient.query<{
      database: string;
      role: string;
      version: string;
      read_only: string;
    }>(`
      select current_database() as database, current_user as role,
        current_setting('server_version') as version,
        current_setting('transaction_read_only') as read_only
    `);
    const actual = identity.rows[0];
    if (
      actual?.database !== target.database ||
      actual.role !== target.admin ||
      !actual.version.startsWith("18.") ||
      actual.read_only !== "on"
    )
      throw new Error("Connected Neon database identity mismatch");

    const artifacts = readBaselineArtifacts("packages/database/migrations");
    const migrationState = await inspectMigrationHistory(
      ownerClient,
      artifacts,
      target.migrator,
    );
    if (migrationState !== "UP_TO_DATE")
      throw new Error(
        `Role reconciliation requires UP_TO_DATE migrations; observed ${migrationState}`,
      );

    const applied = await ownerClient.query<{ count: number }>(
      "select count(*)::int as count from drizzle.__drizzle_migrations",
    );
    if (applied.rows[0]?.count !== artifacts.entries.length)
      throw new Error("Migration history count does not match local artifacts");

    const roles = await ownerClient.query<{
      rolname: string;
      rolcanlogin: boolean;
      rolinherit: boolean;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolreplication: boolean;
      rolbypassrls: boolean;
    }>(
      `select rolname,rolcanlogin,rolinherit,rolsuper,rolcreatedb,
              rolcreaterole,rolreplication,rolbypassrls
         from pg_roles where rolname=any($1::text[]) order by rolname`,
      [[target.migrator, target.runtime]],
    );
    await ownerClient.query("ROLLBACK");

    if (
      roles.rows.length !== 2 ||
      roles.rows.some(
        (role) =>
          role.rolcanlogin !==
            expectedLoginState[
              role.rolname === target.migrator ? "migrator" : "runtime"
            ] ||
          role.rolinherit ||
          role.rolsuper ||
          role.rolcreatedb ||
          role.rolcreaterole ||
          role.rolreplication ||
          role.rolbypassrls,
      )
    )
      throw new Error(
        "Expected migrator LOGIN and runtime NOLOGIN with least-privilege role attributes",
      );

    await reconcileRolePrivileges(
      ownerClient,
      migratorClient,
      target,
      expectedLoginState,
    );
    await ownerClient.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const verified = await ownerClient.query<{
      runtime_login: boolean;
      migrator_login: boolean;
      memberships: number;
      runtime_history_usage: boolean;
      runtime_history_select: boolean;
      runtime_account_lock_execute: boolean;
      runtime_household_command_execute: boolean;
      runtime_public_create: boolean;
    }>(`
      select
        (select rolcanlogin from pg_roles where rolname='home_os_runtime') as runtime_login,
        (select rolcanlogin from pg_roles where rolname='home_os_migrator') as migrator_login,
        (select count(*)::int from pg_auth_members membership
          join pg_roles member_role on member_role.oid=membership.member
          where member_role.rolname=any(array['home_os_runtime','home_os_migrator'])) as memberships,
        has_schema_privilege('home_os_runtime','drizzle','USAGE') as runtime_history_usage,
        has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','SELECT') as runtime_history_select,
        has_function_privilege('home_os_runtime','public.lock_active_application_user(uuid)','EXECUTE') as runtime_account_lock_execute,
        not has_function_privilege('home_os_runtime','public.lock_household_command_state(uuid,uuid,uuid,text)','EXECUTE') as runtime_old_household_lock_denied,
        (select count(function.oid)=5 and bool_and(
          has_function_privilege('home_os_runtime',capability.oid,'EXECUTE') and
          pg_get_userbyid(function.proowner)='home_os_migrator' and function.prosecdef and
          function.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] and
          not exists (select 1 from aclexplode(coalesce(function.proacl,acldefault('f',function.proowner))) acl where acl.grantee=0 and acl.privilege_type='EXECUTE'))
          from unnest(ARRAY[
            to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,uuid,text)'),
            to_regprocedure('public.persist_household_name_from_core(uuid,uuid,text,text)'),
            to_regprocedure('public.persist_household_selection_from_core(uuid,uuid,uuid)'),
            to_regprocedure('public.persist_household_membership_role_from_core(uuid,uuid,uuid,uuid,integer,integer,text)'),
            to_regprocedure('public.persist_household_membership_end_from_core(uuid,uuid,uuid,uuid,integer,integer,text,timestamptz)')
          ]) as capability(oid) left join pg_proc function on function.oid=capability.oid) as runtime_household_command_execute,
        has_schema_privilege('home_os_runtime','public','CREATE') as runtime_public_create
    `);
    await ownerClient.query("ROLLBACK");
    const result = verified.rows[0];
    if (
      result?.runtime_login !== false ||
      result.migrator_login !== true ||
      result.memberships !== 0 ||
      result.runtime_history_usage !== false ||
      result.runtime_history_select !== false ||
      result.runtime_account_lock_execute !== true ||
      result.runtime_old_household_lock_denied !== true ||
      result.runtime_household_command_execute !== true ||
      result.runtime_public_create !== false
    )
      throw new Error(
        "Post-migration privilege reconciliation failed verification",
      );

    console.log(
      JSON.stringify({
        target: "production",
        database: target.database,
        branch: "production",
        migrationState,
        appliedMigrations: applied.rows[0].count,
        artifactSetSha256: artifacts.artifactSetHash,
        runtimeLoginPreserved: false,
        migratorLoginPreserved: true,
        runtimeCatalogPrivilegesVerified: true,
        runtimeJournalAccess: false,
      }),
    );
  } catch (error) {
    operationError = error;
  } finally {
    await ownerClient.query("ROLLBACK").catch(() => {});
    let cleanupFailed = false;
    if (migrationLocked) {
      try {
        await releaseMigrationLock(ownerClient);
      } catch {
        cleanupFailed = true;
      }
    }
    try {
      await ownerClient.end();
    } catch {
      cleanupFailed = true;
    }
    await migratorClient.end().catch(() => {
      cleanupFailed = true;
    });
    if (cleanupFailed && operationError === undefined)
      operationError = new Error(
        "Reconciliation completed but cleanup was not confirmed",
      );
  }
  if (operationError !== undefined) throw operationError;
}

main().catch((error: unknown) => {
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[0-9A-Z]{5}$/.test(error.code)
      ? ` (SQLSTATE ${error.code})`
      : "";
  const message =
    error instanceof Error ? error.message : "unknown reconciliation failure";
  console.error(`Post-migration role reconciliation failed${code}: ${message}`);
  process.exitCode = 1;
});
