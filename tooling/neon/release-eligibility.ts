import pg from "pg";
import {
  inspectMigrationHistory,
  readBaselineArtifacts,
} from "../../packages/database/src/migration-safety.js";
import { verifyReleaseReaderPrivileges } from "./release-reader-contract.js";
import { orgId, projectId } from "./target.mjs";

const expectedHost =
  process.env.HOME_OS_NEON_ENDPOINT_HOST?.trim().toLowerCase();
const apiKey = process.env.HOME_OS_RELEASE_NEON_API_KEY?.trim();
const connectionString = process.env.HOME_OS_RELEASE_DATABASE_URL;

function requireValue(value: string | undefined, label: string): string {
  if (!value) throw new Error(`${label} is not configured`);
  return value;
}

async function api(path: string): Promise<unknown> {
  const response = await fetch(`https://console.neon.tech/api/v2${path}`, {
    headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    throw new Error(`Neon identity check failed (HTTP ${response.status})`);
  return response.json();
}

async function main(): Promise<void> {
  requireValue(expectedHost, "Expected Neon endpoint host");
  requireValue(apiKey, "Read-only Neon API credential");
  requireValue(connectionString, "Read-only release database credential");

  const projectData = (await api(`/projects/${projectId}`)) as {
    project?: { id?: string; org_id?: string; pg_version?: string };
  };
  const project = projectData.project;
  if (
    project?.id !== projectId ||
    project.org_id !== orgId ||
    !String(project.pg_version ?? "").startsWith("18")
  )
    throw new Error("Neon project identity or PostgreSQL version mismatch");

  const branchData = (await api(`/projects/${projectId}/branches`)) as {
    branches?: Array<{ id?: string; name?: string }>;
  };
  const branch = branchData.branches?.find(
    (item) => item.name === "production",
  );
  if (!branch?.id)
    throw new Error("Neon production branch identity unavailable");
  const endpointData = (await api(`/projects/${projectId}/endpoints`)) as {
    endpoints?: Array<{ host?: string; branch_id?: string; type?: string }>;
  };
  if (
    !endpointData.endpoints?.some(
      (item) =>
        item.host === expectedHost &&
        item.branch_id === branch.id &&
        item.type === "read_write",
    )
  )
    throw new Error(
      "Configured Neon endpoint is not attached to the production branch",
    );

  const url = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname.toLowerCase() !== expectedHost ||
    url.username !== "home_os_release_reader" ||
    url.pathname !== "/neondb" ||
    (url.port && url.port !== "5432") ||
    url.searchParams.get("sslmode") !== "verify-full" ||
    [...url.searchParams.keys()].some(
      (key) => !["sslmode", "channel_binding"].includes(key),
    )
  )
    throw new Error("Read-only Neon release target rejected");

  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    application_name: "home-os-release-eligibility",
  });
  try {
    await client.connect();
    if (
      client.connection.stream.encrypted !== true ||
      client.connection.stream.authorized !== true
    )
      throw new Error("Neon TLS verification failed");
    await client.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const identity = await client.query<{
      database: string;
      role: string;
      server_version: string;
      transaction_read_only: string;
      memberships: number;
    }>(
      `select current_database() as database,current_user as role,
              current_setting('server_version') as server_version,
              current_setting('transaction_read_only') as transaction_read_only,
              (select count(*)::int from pg_roles r where r.rolname<>current_user and pg_has_role(current_user,r.oid,'MEMBER')) as memberships`,
    );
    const actual = identity.rows[0];
    if (
      actual?.database !== "neondb" ||
      actual.role !== "home_os_release_reader" ||
      !actual.server_version.startsWith("18.") ||
      actual.transaction_read_only !== "on" ||
      actual.memberships !== 0
    )
      throw new Error("Connected Neon release identity mismatch");

    const artifacts = readBaselineArtifacts("packages/database/migrations");
    const state = await inspectMigrationHistory(client, artifacts);
    const history = await client.query<{ hash: string; created_at: string }>(
      "select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id",
    );
    const firstPending = artifacts.entries[history.rows.length]?.tag ?? null;
    const releaseReaderPrivilegesVerified =
      await verifyReleaseReaderPrivileges(client);
    let runtimePrivilegesVerified: boolean | null = null;
    let runtimeRoleMemberships: number | null = null;
    if (state === "UP_TO_DATE") {
      const runtimeContract = await client.query<{
        valid: boolean;
        memberships: number;
      }>(`
        select
        (select count(*)::int from pg_roles r where r.rolname <> 'home_os_runtime' and pg_has_role('home_os_runtime',r.oid,'MEMBER')) as memberships,
        has_table_privilege('home_os_runtime','public.application_metadata','SELECT') and
        not (has_table_privilege('home_os_runtime','public.application_metadata','INSERT') or has_table_privilege('home_os_runtime','public.application_metadata','UPDATE') or has_table_privilege('home_os_runtime','public.application_metadata','DELETE')) and
        has_table_privilege('home_os_runtime','public.application_user','SELECT') and
        not (has_table_privilege('home_os_runtime','public.application_user','INSERT') or has_table_privilege('home_os_runtime','public.application_user','UPDATE') or has_table_privilege('home_os_runtime','public.application_user','DELETE')) and
        has_table_privilege('home_os_runtime','public.household','SELECT') and
        has_table_privilege('home_os_runtime','public.household','INSERT') and
        not (has_table_privilege('home_os_runtime','public.household','UPDATE') or has_table_privilege('home_os_runtime','public.household','DELETE') or has_table_privilege('home_os_runtime','public.household','TRUNCATE')) and
        has_table_privilege('home_os_runtime','public.household_membership','SELECT') and
        has_table_privilege('home_os_runtime','public.household_membership','INSERT') and
        not (has_table_privilege('home_os_runtime','public.household_membership','UPDATE') or has_table_privilege('home_os_runtime','public.household_membership','DELETE') or has_table_privilege('home_os_runtime','public.household_membership','TRUNCATE')) and
        has_table_privilege('home_os_runtime','public.household_onboarding','SELECT') and
        has_table_privilege('home_os_runtime','public.household_onboarding','INSERT') and
        not (has_table_privilege('home_os_runtime','public.household_onboarding','UPDATE') or has_table_privilege('home_os_runtime','public.household_onboarding','DELETE') or has_table_privilege('home_os_runtime','public.household_onboarding','TRUNCATE')) and
        not has_database_privilege('home_os_runtime',current_database(),'CREATE') and
        not has_schema_privilege('home_os_runtime','public','CREATE') and
        not has_schema_privilege('home_os_runtime','drizzle','USAGE') and
        not has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','SELECT') and
        not has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','INSERT') and
        has_function_privilege('home_os_runtime',to_regprocedure('public.lock_active_application_user(uuid)'),'EXECUTE') and
        not has_function_privilege('home_os_runtime',to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,text)'),'EXECUTE') and
        (select pg_get_userbyid(p.proowner)='home_os_migrator' and p.prosecdef and p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] from pg_proc p where p.oid=to_regprocedure('public.lock_active_application_user(uuid)')) and
        not exists (select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl where p.oid=to_regprocedure('public.lock_active_application_user(uuid)') and acl.grantee=0 and acl.privilege_type='EXECUTE') and
        (select count(function.oid)=5 and bool_and(has_function_privilege('home_os_runtime',capability.oid,'EXECUTE') and pg_get_userbyid(function.proowner)='home_os_migrator' and function.prosecdef and function.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] and not exists (select 1 from aclexplode(coalesce(function.proacl,acldefault('f',function.proowner))) acl where acl.grantee=0 and acl.privilege_type='EXECUTE'))
           from unnest(ARRAY[to_regprocedure('public.lock_household_command_state(uuid,uuid,uuid,uuid,text)'),to_regprocedure('public.persist_household_name_from_core(uuid,uuid,text,text)'),to_regprocedure('public.persist_household_selection_from_core(uuid,uuid,uuid)'),to_regprocedure('public.persist_household_membership_role_from_core(uuid,uuid,uuid,uuid,integer,integer,text)'),to_regprocedure('public.persist_household_membership_end_from_core(uuid,uuid,uuid,uuid,integer,integer,text,timestamptz)')]) as capability(oid)
           left join pg_proc function on function.oid=capability.oid) as valid
      `);
      runtimePrivilegesVerified =
        runtimeContract.rows[0]?.valid === true &&
        runtimeContract.rows[0]?.memberships === 0;
      runtimeRoleMemberships = runtimeContract.rows[0]?.memberships ?? null;
    }
    await client.query("ROLLBACK");
    const result = {
      target: "production",
      database: "neondb",
      branch: "production",
      migrationState: state,
      appliedMigrations: history.rows.length,
      expectedMigrations: artifacts.entries.length,
      firstPendingMigration: firstPending,
      artifactSetSha256: artifacts.artifactSetHash,
      runtimePrivilegesVerified,
      runtimePrivilegeState:
        state === "UP_TO_DATE"
          ? runtimePrivilegesVerified
            ? "VERIFIED"
            : "FAILED"
          : "NOT_VERIFIED_SCHEMA_PENDING",
      releaseReaderPrivilegesVerified,
      runtimeRoleMemberships,
    };
    console.log(JSON.stringify(result));
    if (
      state !== "UP_TO_DATE" ||
      !releaseReaderPrivilegesVerified ||
      runtimePrivilegesVerified !== true
    )
      throw new Error(
        `Release blocked: migration state ${state}; release-reader privileges ${releaseReaderPrivilegesVerified ? "verified" : "failed"}; runtime privileges ${runtimePrivilegesVerified === null ? "not verified because schema is pending" : runtimePrivilegesVerified ? "verified" : "failed"}`,
      );
  } finally {
    await client.end();
  }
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
    error instanceof Error
      ? error.message
      : "unknown release eligibility failure";
  console.error(`Neon release eligibility failed${code}: ${message}`);
  process.exitCode = 1;
});
