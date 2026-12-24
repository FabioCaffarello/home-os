import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";
import { loadConfig } from "../cloudflare/config.mjs";
import { verifyMigrationPrefix } from "./migration-prefix.mjs";
import { orgId, projectId } from "./target.mjs";

let stage = "initialization";

function neonJson(config, args) {
  const result = spawnSync(
    "pnpm",
    ["exec", "neon", ...args, "--output", "json", "--no-analytics"],
    {
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, NEON_API_KEY: config.NEON_API_KEY },
    },
  );
  if (result.error || result.status !== 0)
    throw new Error("Neon target identity could not be verified");
  return JSON.parse(result.stdout);
}

async function main() {
  stage = "configuration";
  const config = loadConfig();
  if (
    config.HOME_OS_ENV !== "production" ||
    config.NEON_PROJECT_ID !== projectId ||
    !config.NEON_API_KEY?.trim()
  )
    throw new Error("Production Neon configuration is incomplete");
  stage = "project-and-branch-verification";
  const projectResponse = neonJson(config, ["projects", "get", projectId]);
  const project = projectResponse.project ?? projectResponse;
  if (
    project.id !== projectId ||
    project.org_id !== orgId ||
    !String(project.pg_version).startsWith("18")
  )
    throw new Error("Neon project identity mismatch");
  const branchResponse = neonJson(config, [
    "branches",
    "get",
    "production",
    "--project-id",
    projectId,
  ]);
  const branch = branchResponse.branch ?? branchResponse;
  if (branch.name !== "production" || typeof branch.id !== "string")
    throw new Error("Neon branch identity mismatch");
  const endpointResponse = neonJson(config, [
    "api",
    `/projects/${projectId}/endpoints`,
  ]);
  const endpoints = Array.isArray(endpointResponse.endpoints)
    ? endpointResponse.endpoints
    : endpointResponse;
  if (!Array.isArray(endpoints))
    throw new Error("Neon endpoint identity unavailable");

  const results = [];
  let migrationState = "UNKNOWN";
  let appliedMigrationCount = 0;
  let expectedMigrationCount = 0;
  let firstPendingMigration = null;
  for (const [roleName, key] of [
    ["home_os_migrator", "HOME_OS_ADMIN_DATABASE_URL"],
    ["home_os_runtime", "HOME_OS_RUNTIME_DATABASE_URL"],
  ]) {
    stage = `${roleName}-authentication`;
    const urlValue = config[key];
    if (!urlValue) throw new Error("Required role credential is unavailable");
    const url = new URL(urlValue);
    if (
      !url.hostname.endsWith(".neon.tech") ||
      url.hostname.includes("-pooler") ||
      (url.port !== "" && url.port !== "5432") ||
      url.pathname !== "/neondb" ||
      url.username !== roleName ||
      url.searchParams.get("sslmode") !== "verify-full" ||
      [...url.searchParams.keys()].some(
        (name) => !["sslmode", "channel_binding"].includes(name),
      )
    )
      throw new Error("Role connection target rejected");
    if (
      !endpoints.some(
        (item) =>
          item.host === url.hostname &&
          item.branch_id === branch.id &&
          item.type === "read_write",
      )
    )
      throw new Error(
        "Role endpoint is not correlated with the production branch",
      );

    const client = new pg.Client({
      connectionString: urlValue,
      connectionTimeoutMillis: 10000,
      statement_timeout: 10000,
      application_name: "home-os-role-readiness-check",
    });
    try {
      await client.connect();
      const tls = client.connection.stream;
      if (tls.encrypted !== true || tls.authorized !== true)
        throw new Error("Role connection TLS verification failed");
      await client.query("SET default_transaction_read_only = on");
      const identity = await client.query(`
        select current_database() as database,current_user as role,
               current_setting('server_version') as version,
               (select count(*)::int from pg_roles r where r.rolname<>current_user and pg_has_role(current_user,r.oid,'MEMBER')) as memberships,
               has_database_privilege(current_user,current_database(),'CREATE') as database_create,
               has_schema_privilege(current_user,'public','CREATE') as public_create,
               has_schema_privilege(current_user,'drizzle','USAGE') as history_usage,
               has_schema_privilege(current_user,'drizzle','CREATE') as history_create
      `);
      const actual = identity.rows[0];
      if (
        actual.database !== "neondb" ||
        actual.role !== roleName ||
        !String(actual.version).startsWith("18.") ||
        actual.memberships !== 0
      )
        throw new Error(
          "Authenticated role identity or membership is unexpected",
        );
      if (roleName === "home_os_migrator") {
        stage = "migrator-privilege-verification";
        if (
          !actual.database_create ||
          !actual.public_create ||
          !actual.history_create ||
          !actual.history_usage
        )
          throw new Error("Migrator required privileges are missing");
        const journal = JSON.parse(
          readFileSync(
            "packages/database/migrations/meta/_journal.json",
            "utf8",
          ),
        );
        const history = await client.query(
          "select id,hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id",
        );
        const migration = verifyMigrationPrefix({
          journal,
          rows: history.rows,
          migrationFolder: "packages/database/migrations",
        });
        migrationState = migration.state;
        appliedMigrationCount = migration.applied;
        expectedMigrationCount = migration.expected;
        firstPendingMigration = migration.firstPending;
        const owner = await client.query(
          "select pg_get_userbyid(relowner) as owner from pg_class where oid='drizzle.__drizzle_migrations'::regclass",
        );
        if (owner.rows[0]?.owner !== "home_os_migrator")
          throw new Error("Migration history ownership mismatch");
        results.push({
          role: roleName,
          authenticated: true,
          clientTlsVerified: true,
          targetVerified: true,
          privilegesVerified: true,
          migrationState,
          appliedMigrations: history.rows.length,
          expectedMigrations: expectedMigrationCount,
          firstPendingMigration: migration.firstPending,
        });
        continue;
      } else {
        stage = "runtime-privilege-verification";
        const access = await client.query(`
          select (select has_table_privilege(current_user,c.oid,'SELECT') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='application_metadata') as metadata_select,
                 (select (has_table_privilege(current_user,c.oid,'INSERT') or has_table_privilege(current_user,c.oid,'UPDATE') or has_table_privilege(current_user,c.oid,'DELETE')) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='application_metadata') as metadata_write,
                 (select has_table_privilege(current_user,c.oid,'SELECT') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='application_user') as user_select,
                 (select (has_table_privilege(current_user,c.oid,'INSERT') or has_table_privilege(current_user,c.oid,'UPDATE') or has_table_privilege(current_user,c.oid,'DELETE')) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='application_user') as user_write,
                 has_table_privilege(current_user,'public.household','SELECT') as household_select,
                 has_table_privilege(current_user,'public.household','INSERT') as household_insert,
                 (has_table_privilege(current_user,'public.household','UPDATE') or has_table_privilege(current_user,'public.household','DELETE') or has_table_privilege(current_user,'public.household','TRUNCATE')) as household_write,
                 has_table_privilege(current_user,'public.household_membership','SELECT') as membership_select,
                 has_table_privilege(current_user,'public.household_membership','INSERT') as membership_insert,
                 (has_table_privilege(current_user,'public.household_membership','UPDATE') or has_table_privilege(current_user,'public.household_membership','DELETE') or has_table_privilege(current_user,'public.household_membership','TRUNCATE')) as membership_write,
                 has_table_privilege(current_user,'public.household_onboarding','SELECT') as onboarding_select,
                 has_table_privilege(current_user,'public.household_onboarding','INSERT') as onboarding_insert,
                 (has_table_privilege(current_user,'public.household_onboarding','UPDATE') or has_table_privilege(current_user,'public.household_onboarding','DELETE') or has_table_privilege(current_user,'public.household_onboarding','TRUNCATE')) as onboarding_write,
                 has_function_privilege(current_user,to_regprocedure('public.lock_active_application_user(uuid)'),'EXECUTE') as account_lock_execute,
                 not has_function_privilege(current_user,to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,text)'),'EXECUTE') as superseded_household_lock_denied,
                 (select pg_get_userbyid(p.proowner)='home_os_migrator' and p.prosecdef and p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] from pg_proc p where p.oid=to_regprocedure('public.lock_active_application_user(uuid)')) as account_lock_hardened,
                 exists (select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where p.oid=to_regprocedure('public.lock_active_application_user(uuid)') and acl.grantee=0 and acl.privilege_type='EXECUTE') as account_lock_public_execute,
                 (select count(function.oid)=5 and bool_and(has_function_privilege(current_user,capability.oid,'EXECUTE') and pg_get_userbyid(function.proowner)='home_os_migrator' and function.prosecdef and function.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] and not exists (select 1 from aclexplode(coalesce(function.proacl,acldefault('f',function.proowner))) acl where acl.grantee=0 and acl.privilege_type='EXECUTE'))
                    from unnest(ARRAY[to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,uuid,text)'),to_regprocedure('public.persist_household_name_from_core(uuid,uuid,text,text)'),to_regprocedure('public.persist_household_selection_from_core(uuid,uuid,uuid)'),to_regprocedure('public.persist_household_membership_role_from_core(uuid,uuid,uuid,uuid,integer,integer,text)'),to_regprocedure('public.persist_household_membership_end_from_core(uuid,uuid,uuid,uuid,integer,integer,text,timestamptz)')]) as capability(oid)
                    left join pg_proc function on function.oid=capability.oid) as household_command_capabilities,
                 (select has_table_privilege(current_user,c.oid,'SELECT') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='drizzle' and c.relname='__drizzle_migrations') as history_read,
                 has_database_privilege(current_user,current_database(),'CREATE') as database_create
        `);
        stage = "runtime-effective-privilege-check";
        if (
          access.rows[0]?.metadata_select !== true ||
          access.rows[0]?.metadata_write !== false ||
          access.rows[0]?.user_select !== true ||
          access.rows[0]?.user_write !== false ||
          access.rows[0]?.household_select !== true ||
          access.rows[0]?.household_insert !== true ||
          access.rows[0]?.household_write !== false ||
          access.rows[0]?.membership_select !== true ||
          access.rows[0]?.membership_insert !== true ||
          access.rows[0]?.membership_write !== false ||
          access.rows[0]?.onboarding_select !== true ||
          access.rows[0]?.onboarding_insert !== true ||
          access.rows[0]?.onboarding_write !== false ||
          (migrationState === "UP_TO_DATE" &&
            access.rows[0]?.account_lock_execute !== true) ||
          (migrationState === "UP_TO_DATE" &&
            access.rows[0]?.account_lock_hardened !== true) ||
          (migrationState === "UP_TO_DATE" &&
            access.rows[0]?.account_lock_public_execute !== false) ||
          (migrationState === "UP_TO_DATE" &&
            access.rows[0]?.superseded_household_lock_denied !== true) ||
          (migrationState === "UP_TO_DATE" &&
            access.rows[0]?.household_command_capabilities !== true) ||
          access.rows[0]?.history_read !== false ||
          access.rows[0]?.database_create !== false ||
          actual.public_create !== false ||
          actual.history_usage !== false
        )
          throw new Error(
            "Runtime effective privileges differ from the approved contract",
          );
        stage = "runtime-metadata-read-probe";
        await client.query(
          "select key,format_version from public.application_metadata limit 0",
        );
        stage = "runtime-user-read-probe";
        await client.query(
          "select id,identity_subject,active from public.application_user limit 0",
        );
      }
      results.push({
        role: roleName,
        authenticated: true,
        clientTlsVerified: true,
        targetVerified: true,
        basePrivilegesVerified: true,
        privilegesVerified: migrationState === "UP_TO_DATE",
        migrationState,
        appliedMigrations: appliedMigrationCount,
        expectedMigrations: expectedMigrationCount,
        privilegeVerificationState:
          migrationState === "PENDING" ? "BLOCKED_BY_SCHEMA" : "VERIFIED",
        schemaDependentPrivileges:
          migrationState === "PENDING"
            ? "NOT_VERIFIABLE_PENDING_SCHEMA"
            : "VERIFIED",
        firstPendingMigration,
      });
    } finally {
      await client.end();
    }
  }
  console.log(
    JSON.stringify({
      project: projectId,
      branch: "production",
      database: "neondb",
      roles: results,
    }),
  );
}

main().catch((error) => {
  const code =
    typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
      ? ` (SQLSTATE ${error.code})`
      : "";
  const category =
    typeof error?.code === "string" &&
    /^(ECONN|EHOST|ENET|ETIMEDOUT|ERR_TLS)/.test(error.code)
      ? "network-or-tls"
      : error instanceof TypeError
        ? "local-type-error"
        : error?.name === "Error"
          ? "operation-failed"
          : "unclassified";
  const errorKind =
    typeof error?.constructor?.name === "string" &&
    /^[A-Za-z]{1,40}$/.test(error.constructor.name)
      ? error.constructor.name
      : typeof error;
  console.error(
    `Neon application role verification failed during ${stage}${code} (${category}; ${errorKind}); credential and database details withheld.`,
  );
  process.exitCode = 1;
});
