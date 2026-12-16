import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { loadConfig } from "../cloudflare/config.mjs";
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
  if (process.env.TARGET !== "production" || process.env.APPLY !== "yes")
    throw new Error("Runtime grant requires TARGET=production APPLY=yes");
  const config = loadConfig();
  if (
    config.HOME_OS_ENV !== "production" ||
    config.NEON_PROJECT_ID !== projectId ||
    !config.NEON_API_KEY?.trim() ||
    !config.HOME_OS_ADMIN_DATABASE_URL
  )
    throw new Error(
      "Production Neon configuration is incomplete or mismatched",
    );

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

  const connectionUrl = new URL(config.HOME_OS_ADMIN_DATABASE_URL);
  if (
    !["postgres:", "postgresql:"].includes(connectionUrl.protocol) ||
    !connectionUrl.hostname.endsWith(".neon.tech") ||
    connectionUrl.hostname.includes("-pooler") ||
    (connectionUrl.port !== "" && connectionUrl.port !== "5432") ||
    connectionUrl.pathname !== "/neondb" ||
    connectionUrl.username !== "home_os_migrator" ||
    connectionUrl.searchParams.get("sslmode") !== "verify-full" ||
    [...connectionUrl.searchParams.keys()].some(
      (name) => !["sslmode", "channel_binding"].includes(name),
    )
  )
    throw new Error("Direct migrator connection target rejected");
  if (
    !endpoints.some(
      (endpoint) =>
        endpoint.host === connectionUrl.hostname &&
        endpoint.branch_id === branch.id &&
        endpoint.type === "read_write",
    )
  )
    throw new Error(
      "Migrator endpoint does not match the authorized Neon branch",
    );

  stage = "migrator-authentication";
  const client = new pg.Client({
    connectionString: config.HOME_OS_ADMIN_DATABASE_URL,
    connectionTimeoutMillis: 10000,
    statement_timeout: 10000,
    application_name: "home-os-runtime-metadata-grant",
  });
  try {
    await client.connect();
    const tls = client.connection.stream;
    if (tls.encrypted !== true || tls.authorized !== true)
      throw new Error("Migrator TLS verification failed");
    const identity = await client.query(`
      select current_database() as database,current_user as role,
             current_setting('server_version') as version,
             (select count(*)::int from pg_roles r where r.rolname<>current_user and pg_has_role(current_user,r.oid,'MEMBER')) as memberships,
             pg_get_userbyid((select relowner from pg_class where oid=to_regclass('public.application_metadata'))) as metadata_owner,
             to_regclass('drizzle.__drizzle_migrations') is not null as history_present
    `);
    const actual = identity.rows[0];
    if (
      actual.database !== "neondb" ||
      actual.role !== "home_os_migrator" ||
      !String(actual.version).startsWith("18.") ||
      actual.memberships !== 0 ||
      actual.metadata_owner !== "home_os_migrator" ||
      actual.history_present !== true
    )
      throw new Error("Migrator or post-migration target identity mismatch");

    stage = "migration-history-verification";
    const journal = JSON.parse(
      readFileSync("packages/database/migrations/meta/_journal.json", "utf8"),
    );
    if (
      !Array.isArray(journal.entries) ||
      journal.entries.length < 1 ||
      journal.entries[0]?.tag !== "0000_last_wonder_man"
    )
      throw new Error("Local migration journal has no authorized baseline");
    const history = await client.query(
      "select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id",
    );
    if (
      history.rows.length !== journal.entries.length ||
      journal.entries.some((entry, index) => {
        const sql = readFileSync(
          `packages/database/migrations/${entry.tag}.sql`,
        );
        return (
          history.rows[index]?.hash !==
            createHash("sha256").update(sql).digest("hex") ||
          history.rows[index]?.created_at !== String(entry.when)
        );
      })
    )
      throw new Error(
        "Remote migration history differs from versioned artifacts",
      );

    stage = "runtime-grant";
    const before = await client.query(`
      select has_table_privilege('home_os_runtime','public.application_metadata','SELECT') as can_select,
             (has_table_privilege('home_os_runtime','public.application_metadata','INSERT') or
              has_table_privilege('home_os_runtime','public.application_metadata','UPDATE') or
              has_table_privilege('home_os_runtime','public.application_metadata','DELETE') or
              has_table_privilege('home_os_runtime','public.application_metadata','TRUNCATE') or
              has_table_privilege('home_os_runtime','public.application_metadata','REFERENCES') or
             has_table_privilege('home_os_runtime','public.application_metadata','TRIGGER')) as can_write,
             has_table_privilege('home_os_runtime','public.application_user','SELECT') as can_read_users,
             (has_table_privilege('home_os_runtime','public.application_user','INSERT') or
              has_table_privilege('home_os_runtime','public.application_user','UPDATE') or
              has_table_privilege('home_os_runtime','public.application_user','DELETE') or
              has_table_privilege('home_os_runtime','public.application_user','TRUNCATE') or
              has_table_privilege('home_os_runtime','public.application_user','REFERENCES') or
              has_table_privilege('home_os_runtime','public.application_user','TRIGGER')) as can_write_users,
             has_schema_privilege('home_os_runtime','drizzle','USAGE') as history_usage,
             has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','SELECT') as history_read,
             has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','INSERT') as history_write
    `);
    if (
      before.rows[0]?.can_write === true ||
      before.rows[0]?.can_write_users === true ||
      before.rows[0]?.history_usage === true ||
      before.rows[0]?.history_read === true ||
      before.rows[0]?.history_write === true
    )
      throw new Error(
        "Runtime currently has privileges outside the approved grant",
      );
    await client.query(
      "GRANT SELECT ON TABLE public.application_metadata, public.application_user TO home_os_runtime",
    );
    const after = await client.query(`
      select has_table_privilege('home_os_runtime','public.application_metadata','SELECT') as can_select,
             (has_table_privilege('home_os_runtime','public.application_metadata','INSERT') or
              has_table_privilege('home_os_runtime','public.application_metadata','UPDATE') or
              has_table_privilege('home_os_runtime','public.application_metadata','DELETE') or
              has_table_privilege('home_os_runtime','public.application_metadata','TRUNCATE') or
              has_table_privilege('home_os_runtime','public.application_metadata','REFERENCES') or
              has_table_privilege('home_os_runtime','public.application_metadata','TRIGGER')) as can_write,
             has_table_privilege('home_os_runtime','public.application_user','SELECT') as can_read_users,
             (has_table_privilege('home_os_runtime','public.application_user','INSERT') or
              has_table_privilege('home_os_runtime','public.application_user','UPDATE') or
              has_table_privilege('home_os_runtime','public.application_user','DELETE') or
              has_table_privilege('home_os_runtime','public.application_user','TRUNCATE') or
              has_table_privilege('home_os_runtime','public.application_user','REFERENCES') or
              has_table_privilege('home_os_runtime','public.application_user','TRIGGER')) as can_write_users,
             has_schema_privilege('home_os_runtime','drizzle','USAGE') as history_usage,
             has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','SELECT') as history_read,
             has_table_privilege('home_os_runtime','drizzle.__drizzle_migrations','INSERT') as history_write
    `);
    if (
      after.rows[0]?.can_select !== true ||
      after.rows[0]?.can_write !== false ||
      after.rows[0]?.can_read_users !== true ||
      after.rows[0]?.can_write_users !== false ||
      after.rows[0]?.history_usage !== false ||
      after.rows[0]?.history_read !== false ||
      after.rows[0]?.history_write !== false
    )
      throw new Error("Runtime grant verification failed");
    console.log(
      JSON.stringify({
        target: "Neon production / neondb",
        role: "home_os_migrator",
        grant:
          "SELECT public.application_metadata and application_user to home_os_runtime",
        runtimePrivilegesVerified: true,
        migrationHistoryAccess: false,
      }),
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  const code =
    typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
      ? ` (SQLSTATE ${error.code})`
      : "";
  console.error(
    `Runtime grant failed closed during ${stage}${code}; credential and database details withheld.`,
  );
  process.exitCode = 1;
});
