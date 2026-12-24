import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const roleSql = readFileSync(
  new URL("../../packages/database/provisioning/roles.sql", import.meta.url),
  "utf8",
);
const runtimeFunctionsSql = readFileSync(
  new URL(
    "../../packages/database/provisioning/runtime-functions.sql",
    import.meta.url,
  ),
  "utf8",
);

const safeRole = (value, pattern) =>
  typeof value === "string" && pattern.test(value);

export function temporaryRolePasswords() {
  return {
    migrator: randomBytes(32).toString("hex"),
    runtime: randomBytes(32).toString("hex"),
  };
}

export async function provisionRoles(
  client,
  target,
  passwords = temporaryRolePasswords(),
) {
  await applyRoleSql(client, target, passwords, "bootstrap", {
    migrator: false,
    runtime: false,
  });
}

export async function reconcileRolePrivileges(
  ownerClient,
  migratorClient,
  target,
  expectedLoginState,
) {
  if (
    !expectedLoginState ||
    typeof expectedLoginState.migrator !== "boolean" ||
    typeof expectedLoginState.runtime !== "boolean" ||
    expectedLoginState.migrator !== true
  )
    throw new Error(
      "Role reconciliation requires migrator LOGIN and explicit login states",
    );

  const approvedRemoteTarget =
    target?.database === "neondb" && target?.admin === "neondb_owner";
  if (
    !target ||
    (!approvedRemoteTarget &&
      !safeRole(target.database, /^home_os_[a-z0-9_]{1,48}$/)) ||
    (!approvedRemoteTarget &&
      !safeRole(target.admin, /^home_os_[a-z0-9_]{1,48}$/)) ||
    !safeRole(target.migrator, /^home_os_(migrator|f0_m_[a-f0-9]+)$/) ||
    !safeRole(target.runtime, /^home_os_(runtime|f0_r_[a-f0-9]+)$/)
  )
    throw new Error("Role reconciliation target rejected");

  const identity = await ownerClient.query(
    "select current_database() as database, current_user as admin, current_setting('server_version_num') as version",
  );
  const roles = await ownerClient.query(
    "select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname = any($1::text[]) order by rolname",
    [[target?.migrator, target?.runtime]],
  );
  const memberships = await ownerClient.query(
    "select member_role.rolname from pg_auth_members membership join pg_roles member_role on member_role.oid=membership.member where member_role.rolname=any($1::text[])",
    [[target?.migrator, target?.runtime]],
  );
  const version = Number(identity.rows[0]?.version);
  if (
    identity.rows[0]?.database !== target.database ||
    identity.rows[0]?.admin !== target.admin ||
    !Number.isInteger(version) ||
    version < 180000 ||
    version >= 190000
  )
    throw new Error("Role reconciliation identity mismatch");
  if (
    roles.rows.length !== 2 ||
    roles.rows.some(
      (role) =>
        role.rolinherit ||
        role.rolsuper ||
        role.rolcreatedb ||
        role.rolcreaterole ||
        role.rolreplication ||
        role.rolbypassrls ||
        role.rolcanlogin !==
          expectedLoginState[
            role.rolname === target.migrator ? "migrator" : "runtime"
          ],
    ) ||
    memberships.rows.length !== 0
  )
    throw new Error("Role reconciliation preconditions failed");

  const migratorIdentity = await migratorClient.query(
    "select current_database() as database, current_user as role, current_setting('server_version_num') as version",
  );
  if (
    migratorIdentity.rows[0]?.database !== target.database ||
    migratorIdentity.rows[0]?.role !== target.migrator ||
    Number(migratorIdentity.rows[0]?.version) !== version
  )
    throw new Error("Role reconciliation migrator identity mismatch");

  try {
    await applyRoleSql(
      ownerClient,
      target,
      { migrator: "", runtime: "" },
      "reconcile",
      expectedLoginState,
    );
  } catch (error) {
    throw reconciliationStageError("database-owner grants", error);
  }

  try {
    await migratorClient.query(
      "select set_config('home_os.expected_database',$1,false), set_config('home_os.migrator_role',$2,false), set_config('home_os.runtime_role',$3,false), set_config('home_os.expected_runtime_login',$4,false)",
      [
        target.database,
        target.migrator,
        target.runtime,
        String(expectedLoginState.runtime),
      ],
    );
    await migratorClient.query(runtimeFunctionsSql);
  } catch (error) {
    await migratorClient.query("ROLLBACK").catch(() => {});
    throw reconciliationStageError(
      "migration-owner function grants (database-owner grants committed; safe to rerun)",
      error,
    );
  }
}

function reconciliationStageError(stage, error) {
  const code =
    typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
      ? ` (SQLSTATE ${error.code})`
      : "";
  return new Error(`Role reconciliation failed during ${stage}${code}`);
}

async function applyRoleSql(
  client,
  target,
  passwords,
  mode,
  expectedLoginState = { migrator: false, runtime: false },
) {
  const approvedRemoteTarget =
    target?.database === "neondb" && target?.admin === "neondb_owner";
  if (
    !target ||
    (!approvedRemoteTarget &&
      !safeRole(target.database, /^home_os_[a-z0-9_]{1,48}$/)) ||
    (!approvedRemoteTarget &&
      !safeRole(target.admin, /^home_os_[a-z0-9_]{1,48}$/)) ||
    !safeRole(target.migrator, /^home_os_(migrator|f0_m_[a-f0-9]+)$/) ||
    !safeRole(target.runtime, /^home_os_(runtime|f0_r_[a-f0-9]+)$/)
  ) {
    throw new Error("Role provisioning target rejected");
  }
  if (
    (mode === "bootstrap" &&
      (!/^[a-f0-9]{64}$/.test(passwords.migrator ?? "") ||
        !/^[a-f0-9]{64}$/.test(passwords.runtime ?? ""))) ||
    (mode === "reconcile" &&
      Boolean(passwords.migrator || passwords.runtime)) ||
    !["bootstrap", "reconcile"].includes(mode)
  ) {
    throw new Error("One-time role bootstrap credentials rejected");
  }

  const identity = await client.query(
    "select current_database() as database, current_user as admin, current_setting('server_version_num') as version",
  );
  const version = Number(identity.rows[0]?.version);
  if (
    identity.rows[0]?.database !== target.database ||
    identity.rows[0]?.admin !== target.admin ||
    !Number.isInteger(version) ||
    version < 180000 ||
    version >= 190000
  ) {
    throw new Error("Role provisioning target identity mismatch");
  }

  await client.query(
    "select set_config('home_os.role_mode', $1, false), set_config('home_os.expected_database', $2, false), set_config('home_os.expected_admin', $3, false), set_config('home_os.migrator_role', $4, false), set_config('home_os.runtime_role', $5, false), set_config('home_os.migrator_temp_password', $6, false), set_config('home_os.runtime_temp_password', $7, false), set_config('home_os.expected_migrator_login', $8, false), set_config('home_os.expected_runtime_login', $9, false)",
    [
      mode,
      target.database,
      target.admin,
      target.migrator,
      target.runtime,
      passwords.migrator,
      passwords.runtime,
      String(expectedLoginState.migrator),
      String(expectedLoginState.runtime),
    ],
  );
  try {
    await client.query(roleSql);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

export async function enableProvisionedRoleLogins(client, target) {
  const identity = await client.query(
    "select current_database() as database, current_user as admin, current_setting('server_version_num') as version",
  );
  if (
    identity.rows[0]?.database !== target.database ||
    identity.rows[0]?.admin !== target.admin ||
    !Number.isInteger(Number(identity.rows[0]?.version)) ||
    Number(identity.rows[0].version) < 180000 ||
    Number(identity.rows[0].version) >= 190000 ||
    !(
      target.database === "neondb" ||
      target.database === "home_os_f0_roles_test" ||
      /^home_os_roles_[a-f0-9]+$/.test(target.database) ||
      /^home_os_migration_[a-f0-9]{32}$/.test(target.database) ||
      target.database === "home_os_local"
    ) ||
    !["neondb_owner", "home_os_local"].includes(target.admin)
  ) {
    throw new Error("Role login target identity mismatch");
  }
  const roles = await client.query(
    "select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname = any($1::text[]) order by rolname",
    [[target.migrator, target.runtime]],
  );
  if (
    roles.rows.length !== 2 ||
    roles.rows.some(
      (role) =>
        role.rolinherit ||
        role.rolsuper ||
        role.rolcreatedb ||
        role.rolcreaterole ||
        role.rolreplication ||
        role.rolbypassrls,
    )
  ) {
    throw new Error(
      "Provisioned role attributes are not safe for login enablement",
    );
  }
  await client.query("BEGIN");
  try {
    for (const role of [target.migrator, target.runtime]) {
      await client.query(`ALTER ROLE ${pg.escapeIdentifier(role)} LOGIN`);
    }
    await client.query("COMMIT");
  } catch {
    await client.query("ROLLBACK").catch(() => {});
    throw new Error("Could not enable provisioned role logins");
  }
}

export function isDedicatedLocalRolesTarget(value) {
  try {
    const url = new URL(value);
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      url.port === "55432" &&
      url.username === "home_os_local" &&
      url.pathname === "/home_os_f0_roles_test" &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

async function main() {
  const [command] = process.argv.slice(2);
  if (command === "plan") {
    console.log(
      JSON.stringify(
        {
          target: {
            provider: "Neon",
            organization: "org-cool-pine-50159705",
            project: "dark-salad-15060996",
            branch: "production",
            database: "neondb",
            administrativeRole: "neondb_owner",
          },
          roles: {
            home_os_migrator:
              "Created NOLOGIN with a one-time throwaway secret; provider-reset credentials, then LOGIN. NOINHERIT and no elevated role attributes; CONNECT and database CREATE required by Drizzle, plus CREATE/USAGE on public and drizzle",
            home_os_runtime:
              "Created NOLOGIN with a one-time throwaway secret; provider-reset credentials, then LOGIN. NOINHERIT and no administrative attributes; database CONNECT, public schema USAGE, targeted SELECT on application_metadata after baseline",
          },
          migrationHistory:
            "drizzle schema is inaccessible to runtime; no broad default table or sequence grants",
          remoteMutation: false,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command !== "apply-local" && command !== "verify-local") {
    console.error("Usage: roles.mjs plan | apply-local | verify-local");
    process.exitCode = 2;
    return;
  }

  const url = process.env.HOME_OS_ADMIN_DATABASE_URL;
  if (!url || !isDedicatedLocalRolesTarget(url)) {
    console.error(
      "Role provisioning requires the dedicated local home_os_f0_roles_test target.",
    );
    process.exitCode = 2;
    return;
  }

  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 3000,
  });
  try {
    await client.connect();
    if (command === "apply-local") {
      await provisionRoles(client, {
        database: "home_os_f0_roles_test",
        admin: "home_os_local",
        migrator: "home_os_migrator",
        runtime: "home_os_runtime",
      });
      console.log(
        "Local role provisioning applied and target identity verified.",
      );
    } else {
      const result = await client.query(`
        select current_database() as database,
          current_user as admin,
          current_setting('server_version_num') as version,
          (select count(*) from pg_roles where rolname in ('home_os_migrator','home_os_runtime')) as roles_present,
          (select count(*) from pg_auth_members m join pg_roles member_role on member_role.oid=m.member
            where member_role.rolname in ('home_os_migrator','home_os_runtime')) as role_memberships,
          has_database_privilege('home_os_runtime', current_database(), 'CREATE') as runtime_database_create,
          has_schema_privilege('home_os_runtime', 'public', 'CREATE') as runtime_public_create,
          (to_regnamespace('drizzle') is not null and has_schema_privilege('home_os_runtime','drizzle','USAGE')) as runtime_history_access
      `);
      const status = result.rows[0];
      if (
        status.database !== "home_os_f0_roles_test" ||
        status.admin !== "home_os_local" ||
        !Number.isInteger(Number(status.version)) ||
        Number(status.version) < 180000 ||
        Number(status.version) >= 190000
      ) {
        console.error("Local role verification target identity mismatch.");
        process.exitCode = 1;
        return;
      }
      console.log(
        JSON.stringify({
          target: "local dedicated role database",
          rolesPresent: status.roles_present === "2",
          memberships: status.role_memberships,
          runtimeDatabaseCreate: status.runtime_database_create,
          runtimePublicCreate: status.runtime_public_create,
          runtimeMigrationHistoryAccess: status.runtime_history_access,
        }),
      );
      if (
        status.roles_present !== "2" ||
        status.role_memberships !== "0" ||
        status.runtime_database_create ||
        status.runtime_public_create ||
        status.runtime_history_access
      )
        process.exitCode = 1;
    }
  } catch {
    console.error(
      "Local role provisioning failed; no credentials were logged.",
    );
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  await main();
}
