import { spawnSync } from "node:child_process";
import pg from "pg";
import { loadConfig } from "../cloudflare/config.mjs";
import {
  directRoleConnection,
  parseResetPasswordOutput,
  storeRoleConnections,
  validateRoleConnection,
} from "./credentials.mjs";
import {
  enableProvisionedRoleLogins,
  provisionRoles,
  reconcileRolePrivileges,
  temporaryRolePasswords,
} from "./roles.mjs";
import { orgId, projectId, validateConnectionTarget } from "./target.mjs";

const target = {
  database: "neondb",
  admin: "neondb_owner",
  migrator: "home_os_migrator",
  runtime: "home_os_runtime",
};
const branchName = "production";
let stage = "configuration preflight";
let failureCode = "";
let safeFailureReason = "";
const safeProvisioningErrors = new Set([
  "Database identity mismatch",
  "Administrative role identity mismatch",
  "Database or administrative role is outside the provisioning allowlist",
  "Unexpected role names",
  "A one-time random bootstrap password is required for a new role",
  "Existing role attributes do not match the least-privilege contract",
  "Provisioned roles must not inherit membership in another role",
  "Unexpected default privileges grant access to runtime or PUBLIC",
  "Required public schema is absent",
  "Runtime role unexpectedly owns the public schema",
  "Public schema ownership is unexpected",
  "Runtime role has an unexpected database CREATE privilege",
  "Runtime role has an unexpected CREATE privilege on public",
  "Runtime role unexpectedly owns the migration schema",
  "Migration schema ownership is unexpected",
  "Runtime role has an unexpected direct grant on migration schema",
  "Runtime role or PUBLIC has an unexpected grant on migration objects",
  "Runtime role unexpectedly owns a managed database object",
  "Migration history is not owned by the migration role",
  "application_metadata is not owned by the migration role",
  "PUBLIC has unexpected privileges on application_metadata",
  "Runtime role has unexpected privileges on application_metadata",
]);

function neon(args, apiKey) {
  const result = spawnSync(
    "pnpm",
    ["exec", "neon", ...args, "--no-analytics"],
    {
      encoding: "utf8",
      timeout: 45000,
      env: { ...process.env, NEON_API_KEY: apiKey },
    },
  );
  if (result.error || result.status !== 0) {
    safeFailureReason = `Neon CLI command failed${Number.isInteger(result.status) ? ` with exit status ${result.status}` : ""}`;
    throw new Error(
      "Neon operation failed; details withheld to protect credentials",
    );
  }
  return result.stdout.trim();
}

function neonJson(args, apiKey) {
  try {
    return JSON.parse(neon([...args, "--output", "json"], apiKey));
  } catch {
    throw new Error("Neon returned an unexpected response; details withheld");
  }
}

function rows(response, key) {
  const value = Array.isArray(response) ? response : response?.[key];
  if (!Array.isArray(value))
    throw new Error("Neon resource response was incomplete");
  return value;
}

async function connect(url) {
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 10000,
    statement_timeout: 7000,
    query_timeout: 10000,
    application_name: "home-os-role-provisioning",
  });
  await client.connect();
  const stream = client.connection.stream;
  if (stream.encrypted !== true || stream.authorized !== true) {
    await client.end().catch(() => {});
    throw new Error("TLS certificate validation failed");
  }
  return client;
}

async function verifyIdentity(client, role) {
  const result = await client.query(`
    select session_user, current_user, current_database() as database,
      current_setting('server_version') as version,
      current_setting('transaction_read_only') as read_only,
      (select ssl from pg_stat_ssl where pid = pg_backend_pid()) as server_tls
  `);
  const row = result.rows[0];
  if (
    row?.session_user !== role ||
    row?.current_user !== role ||
    row?.database !== target.database ||
    !row.version.startsWith("18.")
  )
    throw new Error(
      "Authenticated role identity did not match the approved target",
    );
  return {
    authenticated: true,
    role,
    database: row.database,
    version: row.version,
    clientTlsVerified: true,
    serverTlsReported: row.server_tls,
  };
}

async function inspectRemote(client) {
  await client.query("SET default_transaction_read_only = on");
  const identity = await client.query(`
    select current_database() as database, current_user as role,
      current_setting('server_version') as version,
      (select pg_get_userbyid(nspowner) from pg_namespace where nspname='public') as public_owner,
      coalesce((select string_agg(a.privilege_type, ',' order by a.privilege_type)
        from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n',n.nspowner))) a
        where n.nspname='public' and a.grantee=0), '') as public_acl,
      (select datacl::text from pg_database where datname=current_database()) as database_acl
  `);
  const roles = await client.query(
    `
    select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole,
      rolreplication, rolbypassrls
    from pg_roles where rolname = any($1::text[]) order by rolname
  `,
    [[target.migrator, target.runtime]],
  );
  const memberships = await client.query(
    `
    select pg_get_userbyid(m.member) as member, pg_get_userbyid(m.roleid) as granted_role
    from pg_auth_members m join pg_roles member_role on member_role.oid = m.member
    where member_role.rolname = any($1::text[])
  `,
    [[target.migrator, target.runtime]],
  );
  const objects = await client.query(`
    select n.nspname as schema, c.relname as name, pg_get_userbyid(c.relowner) as owner
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','drizzle') and c.relkind in ('r','p','S','v','m','f')
  `);
  const drizzle = await client.query(
    "select nspname, pg_get_userbyid(nspowner) as owner from pg_namespace where nspname='drizzle'",
  );
  if (
    identity.rows[0]?.database !== target.database ||
    identity.rows[0]?.role !== target.admin ||
    !identity.rows[0]?.version.startsWith("18.") ||
    identity.rows[0]?.public_owner !== "pg_database_owner" ||
    identity.rows[0]?.public_acl !== "USAGE" ||
    roles.rows.some(
      (role) =>
        ![target.migrator, target.runtime].includes(role.rolname) ||
        role.rolinherit ||
        role.rolsuper ||
        role.rolcreatedb ||
        role.rolcreaterole ||
        role.rolreplication ||
        role.rolbypassrls,
    ) ||
    memberships.rows.length !== 0 ||
    objects.rows.length !== 0 ||
    drizzle.rows.some(
      (schema) => ![target.admin, target.migrator].includes(schema.owner),
    )
  )
    throw new Error(
      "Remote database state diverges from the approved provisioning baseline",
    );
  return {
    identity: identity.rows[0],
    roles: roles.rows,
    memberships: memberships.rows,
    objects: objects.rows,
    drizzle: drizzle.rows,
  };
}

function ensurePrivateGitIgnored() {
  const ignored = spawnSync("git", ["check-ignore", "-q", "envs/.env.prod"], {
    encoding: "utf8",
  });
  const tracked = spawnSync(
    "git",
    ["ls-files", "--error-unmatch", "envs/.env.prod"],
    { encoding: "utf8" },
  );
  if (ignored.status !== 0 || tracked.status === 0)
    throw new Error(
      "Private production environment file is not safely excluded from Git",
    );
}

async function main() {
  if (process.env.APPLY !== "yes" || process.env.TARGET !== "production") {
    stage = "explicit mutation selectors";
    throw new Error("Remote provisioning requires TARGET=production APPLY=yes");
  }
  ensurePrivateGitIgnored();
  const config = loadConfig();
  if (
    !config.NEON_API_KEY?.trim() ||
    (config.NEON_PROJECT_ID && config.NEON_PROJECT_ID !== projectId)
  )
    throw new Error("Neon authentication or project configuration is invalid");

  const projectResponse = neonJson(
    ["projects", "get", projectId],
    config.NEON_API_KEY,
  );
  const project = projectResponse.project ?? projectResponse;
  if (
    project.id !== projectId ||
    project.org_id !== orgId ||
    project.pg_version !== 18
  )
    throw new Error(
      "Neon project identity or PostgreSQL major version mismatch",
    );
  const branchResponse = neonJson(
    ["branches", "get", branchName, "--project-id", projectId],
    config.NEON_API_KEY,
  );
  const branch = branchResponse.branch ?? branchResponse;
  if (branch.name !== branchName || typeof branch.id !== "string")
    throw new Error("Neon branch identity mismatch");
  const databases = rows(
    neonJson(
      ["databases", "list", "--project-id", projectId, "--branch", branchName],
      config.NEON_API_KEY,
    ),
    "databases",
  );
  const apiRoles = rows(
    neonJson(
      ["roles", "list", "--project-id", projectId, "--branch", branchName],
      config.NEON_API_KEY,
    ),
    "roles",
  );
  if (
    !databases.some(
      (db) => db.name === target.database && db.branch_id === branch.id,
    )
  )
    throw new Error(
      "Approved Neon database was not found on the selected branch",
    );
  if (
    !apiRoles.every((role) => role.branch_id === branch.id) ||
    apiRoles.some(
      (role) =>
        ![target.admin, target.migrator, target.runtime].includes(role.name),
    )
  )
    throw new Error("Neon role inventory differs from the approved target");
  const endpointsResponse = neonJson(
    ["api", `/projects/${projectId}/endpoints`],
    config.NEON_API_KEY,
  );
  const endpoints = rows(endpointsResponse, "endpoints");

  const ownerUrl = neon(
    [
      "connection-string",
      branchName,
      "--project-id",
      projectId,
      "--database-name",
      target.database,
      "--role-name",
      target.admin,
      "--endpoint-type",
      "read_write",
      "--ssl",
      "verify-full",
    ],
    config.NEON_API_KEY,
  );
  const ownerParsed = new URL(ownerUrl);
  if (
    !validateConnectionTarget(ownerUrl) ||
    !endpoints.some(
      (endpoint) =>
        endpoint.branch_id === branch.id &&
        endpoint.host === ownerParsed.hostname &&
        endpoint.type === "read_write",
    )
  )
    throw new Error(
      "Direct connection endpoint does not match the authorized Neon branch",
    );

  const owner = await connect(ownerUrl);
  let roleState;
  try {
    await inspectRemote(owner);
    const catalogRoles = await owner.query(
      "select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname = any($1::text[])",
      [[target.migrator, target.runtime]],
    );
    if (
      catalogRoles.rows.some(
        (role) =>
          role.rolinherit ||
          role.rolsuper ||
          role.rolcreatedb ||
          role.rolcreaterole ||
          role.rolreplication ||
          role.rolbypassrls,
      )
    )
      throw new Error("Existing Home OS role has unsafe attributes");
    roleState = catalogRoles.rows;
    const hasMigrator = roleState.some(
      (role) => role.rolname === target.migrator,
    );
    const hasRuntime = roleState.some(
      (role) => role.rolname === target.runtime,
    );
    const existingAdminUrl = config.HOME_OS_ADMIN_DATABASE_URL?.trim() ?? "";
    const existingRuntimeUrl =
      config.HOME_OS_RUNTIME_DATABASE_URL?.trim() ?? "";
    const anyCredential = Boolean(existingAdminUrl || existingRuntimeUrl);
    const allLoginsEnabled =
      roleState.length === 2 && roleState.every((role) => role.rolcanlogin);
    const allLoginsDisabled =
      roleState.length === 2 && roleState.every((role) => !role.rolcanlogin);
    if (
      anyCredential &&
      (!existingAdminUrl ||
        !existingRuntimeUrl ||
        (!allLoginsEnabled && !allLoginsDisabled))
    )
      throw new Error(
        "Partial role credentials or login state found; refusing password reset",
      );
    if (roleState.length !== 0 && roleState.length !== 2)
      throw new Error("Only one provisioned role exists; refusing to continue");
    if (!anyCredential && roleState.some((role) => role.rolcanlogin))
      throw new Error(
        "A login-enabled Home OS role has no locally stored credential; refusing reset",
      );
    if (
      anyCredential &&
      (!validateRoleConnection(existingAdminUrl, ownerUrl, target.migrator) ||
        !validateRoleConnection(existingRuntimeUrl, ownerUrl, target.runtime))
    )
      throw new Error(
        "Stored Home OS role connections do not match the authorized Neon target",
      );
    if (
      !(allLoginsDisabled || roleState.length === 0 || allLoginsEnabled) ||
      hasMigrator !== hasRuntime
    )
      throw new Error("Partial remote role state is not safe to continue");
    stage = "applying least-privilege role SQL";
    await owner.query("RESET default_transaction_read_only");
    try {
      await provisionRoles(owner, target, temporaryRolePasswords());
    } catch (error) {
      if (typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code))
        failureCode = error.code;
      if (failureCode === "P0001" && safeProvisioningErrors.has(error.message))
        safeFailureReason = error.message;
      throw error;
    }
    await owner.query("SET default_transaction_read_only = on");
  } catch (error) {
    await owner.end().catch(() => {});
    throw error;
  }
  await owner.end();

  let migratorUrl = config.HOME_OS_ADMIN_DATABASE_URL?.trim();
  let runtimeUrl = config.HOME_OS_RUNTIME_DATABASE_URL?.trim();
  if (!migratorUrl && !runtimeUrl) {
    stage = "initializing provider-generated role credentials";
    const passwords = {};
    for (const role of [target.migrator, target.runtime]) {
      try {
        const raw = neon(
          [
            "roles",
            "reset-password",
            role,
            "--project-id",
            projectId,
            "--branch",
            branchName,
            "--wait",
            "--output",
            "json",
          ],
          config.NEON_API_KEY,
        );
        passwords[role] = parseResetPasswordOutput(raw, role);
      } catch {
        safeFailureReason ||= `Provider password reset failed for ${role}; details withheld`;
        throw new Error("Could not initialize the new role credential");
      }
    }
    migratorUrl = directRoleConnection(
      ownerUrl,
      target.migrator,
      passwords[target.migrator],
    );
    runtimeUrl = directRoleConnection(
      ownerUrl,
      target.runtime,
      passwords[target.runtime],
    );
    try {
      storeRoleConnections("envs/.env.prod", {
        migrator: migratorUrl,
        runtime: runtimeUrl,
      });
    } catch {
      safeFailureReason =
        "Private credential file update failed; details withheld";
      throw new Error(
        "Could not store the new database role credentials safely",
      );
    }
  }

  stage = "enabling role logins";
  const ownerForLogin = await connect(ownerUrl);
  try {
    await enableProvisionedRoleLogins(ownerForLogin, target);
  } finally {
    await ownerForLogin.end();
  }

  const authenticated = [];
  stage = "authenticating the new roles over verified TLS";
  for (const [role, url] of [
    [target.migrator, migratorUrl],
    [target.runtime, runtimeUrl],
  ]) {
    const client = await connect(url);
    try {
      authenticated.push(await verifyIdentity(client, role));
    } finally {
      await client.end();
    }
  }

  const ownerAgain = await connect(ownerUrl);
  let privileges;
  stage = "reconciling canonical role privileges";
  try {
    try {
      const migratorForReconciliation = await connect(migratorUrl);
      try {
        await reconcileRolePrivileges(
          ownerAgain,
          migratorForReconciliation,
          target,
          { migrator: true, runtime: true },
        );
      } finally {
        await migratorForReconciliation.end();
      }
    } catch (error) {
      if (typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code))
        failureCode = error.code;
      if (failureCode === "P0001" && safeProvisioningErrors.has(error.message))
        safeFailureReason = error.message;
      throw error;
    }
    stage = "verifying effective privileges";
    await ownerAgain.query("SET default_transaction_read_only = on");
    const result = await ownerAgain.query(
      `
      select r.rolname, r.rolcanlogin, r.rolinherit, r.rolsuper, r.rolcreatedb,
        r.rolcreaterole, r.rolreplication, r.rolbypassrls,
        has_database_privilege(r.rolname,current_database(),'CONNECT') as db_connect,
        has_database_privilege(r.rolname,current_database(),'CREATE') as db_create,
        has_schema_privilege(r.rolname,'public','USAGE') as public_usage,
        has_schema_privilege(r.rolname,'public','CREATE') as public_create,
        coalesce(has_schema_privilege(r.rolname,'drizzle','USAGE'),false) as drizzle_usage,
        coalesce(has_schema_privilege(r.rolname,'drizzle','CREATE'),false) as drizzle_create,
        case when to_regclass('drizzle.__drizzle_migrations') is null then false
          else has_table_privilege(r.rolname,'drizzle.__drizzle_migrations','SELECT') end as migration_select,
        case when to_regclass('drizzle.__drizzle_migrations') is null then false
          else has_table_privilege(r.rolname,'drizzle.__drizzle_migrations','INSERT') end as migration_insert
      from pg_roles r where r.rolname=any($1::text[]) order by r.rolname
    `,
      [[target.migrator, target.runtime]],
    );
    const member = await ownerAgain.query(
      "select count(*)::int as count from pg_auth_members m join pg_roles member_role on member_role.oid=m.member where member_role.rolname=any($1::text[])",
      [[target.migrator, target.runtime]],
    );
    if (result.rows.length !== 2 || member.rows[0]?.count !== 0)
      throw new Error("Remote role privilege verification failed");
    const creatorMemberships = await ownerAgain.query(
      `select pg_get_userbyid(m.member) as member, pg_get_userbyid(m.roleid) as granted_role,
        m.admin_option, m.inherit_option, m.set_option
       from pg_auth_members m join pg_roles granted on granted.oid=m.roleid
       where granted.rolname=any($1::text[]) order by granted.rolname`,
      [[target.migrator, target.runtime]],
    );
    if (
      creatorMemberships.rows.length !== 2 ||
      creatorMemberships.rows.some(
        (row) =>
          row.member !== target.admin ||
          !row.admin_option ||
          row.inherit_option ||
          row.set_option,
      )
    )
      throw new Error(
        "PostgreSQL creator role membership did not match expected ADMIN-only semantics",
      );
    const byName = Object.fromEntries(
      result.rows.map((row) => [row.rolname, row]),
    );
    const m = byName[target.migrator];
    const r = byName[target.runtime];
    if (
      !m.rolcanlogin ||
      m.rolinherit ||
      m.rolsuper ||
      m.rolcreatedb ||
      m.rolcreaterole ||
      m.rolreplication ||
      m.rolbypassrls ||
      !m.db_connect ||
      !m.db_create ||
      !m.public_create ||
      !m.drizzle_usage ||
      !m.drizzle_create
    )
      throw new Error("Migrator privileges do not match the approved contract");
    if (
      !r.rolcanlogin ||
      r.rolinherit ||
      r.rolsuper ||
      r.rolcreatedb ||
      r.rolcreaterole ||
      r.rolreplication ||
      r.rolbypassrls ||
      !r.db_connect ||
      r.db_create ||
      !r.public_usage ||
      r.public_create ||
      r.drizzle_usage ||
      r.drizzle_create ||
      r.migration_select ||
      r.migration_insert
    )
      throw new Error("Runtime privileges do not match the approved contract");
    privileges = {
      roles: result.rows,
      receivedMemberships: member.rows[0].count,
      creatorMemberships: creatorMemberships.rows,
    };
  } finally {
    await ownerAgain.end();
  }

  console.log(
    JSON.stringify(
      {
        target: {
          organization: orgId,
          project: projectId,
          branch: branchName,
          branchId: branch.id,
          database: target.database,
          postgresMajor: 18,
        },
        preflight: "verified",
        rolesProvisioned: [target.migrator, target.runtime],
        credentialsStored: [
          "HOME_OS_ADMIN_DATABASE_URL",
          "HOME_OS_RUNTIME_DATABASE_URL",
        ],
        authenticated,
        privilegeVerification: privileges,
        applicationSchema: "NOT INITIALIZED",
        migrationsApplied: false,
      },
      null,
      2,
    ),
  );
}

try {
  await main();
} catch {
  const safeStages = new Set([
    "explicit mutation selectors",
    "configuration preflight",
    "applying least-privilege role SQL",
    "initializing provider-generated role credentials",
    "enabling role logins",
    "authenticating the new roles over verified TLS",
    "reapplying role SQL",
    "verifying effective privileges",
  ]);
  console.error(
    `Remote role provisioning failed during ${safeStages.has(stage) ? stage : "an unknown stage"}${failureCode ? ` (SQLSTATE ${failureCode})` : ""}; database and credential details withheld.`,
  );
  if (safeFailureReason)
    console.error(`Provisioning check: ${safeFailureReason}.`);
  process.exitCode = 1;
}
