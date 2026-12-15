import { spawnSync } from "node:child_process";
import pg from "pg";
import { loadConfig } from "../cloudflare/config.mjs";
import { projectId, orgId, validateConnectionTarget } from "./target.mjs";
try {
  const config = loadConfig();
  if (
    !config.NEON_API_KEY?.trim() ||
    (config.NEON_PROJECT_ID && config.NEON_PROJECT_ID !== projectId)
  )
    throw new Error("Neon credential or project target invalid");
  const run = (args) => {
    const result = spawnSync(
      "pnpm",
      ["exec", "neon", ...args, "--no-analytics"],
      {
        encoding: "utf8",
        timeout: 30000,
        env: { ...process.env, NEON_API_KEY: config.NEON_API_KEY },
      },
    );
    if (result.status !== 0) throw new Error("Neon query failed");
    return result.stdout.trim();
  };
  const projectResponse = JSON.parse(
    run(["projects", "get", projectId, "--output", "json"]),
  );
  const project = projectResponse.project ?? projectResponse;
  if (project.id !== projectId || project.org_id !== orgId)
    throw new Error("Neon project identity mismatch");
  const branchResponse = JSON.parse(
    run([
      "branches",
      "get",
      "production",
      "--project-id",
      projectId,
      "--output",
      "json",
    ]),
  );
  if ((branchResponse.branch ?? branchResponse).name !== "production")
    throw new Error("Neon branch identity mismatch");
  const connection = run([
    "connection-string",
    "production",
    "--project-id",
    projectId,
    "--database-name",
    "neondb",
    "--role-name",
    "neondb_owner",
    "--endpoint-type",
    "read_write",
    "--ssl",
    "verify-full",
  ]);
  if (!validateConnectionTarget(connection))
    throw new Error("Neon connection target rejected");
  const client = new pg.Client({
    connectionString: connection,
    connectionTimeoutMillis: 10000,
    statement_timeout: 5000,
  });
  try {
    await client.connect();
    const transport = client.connection.stream;
    if (transport.encrypted !== true || transport.authorized !== true)
      throw new Error("TLS certificate not verified");
    await client.query("SET default_transaction_read_only = on");
    const result = await client.query(
      "select current_database() as database, current_user as role, current_setting('server_version') as version, (select ssl from pg_stat_ssl where pid=pg_backend_pid()) as server_tls, current_setting('transaction_read_only') as read_only",
    );
    if (
      result.rows[0]?.database !== "neondb" ||
      result.rows[0]?.role !== "neondb_owner" ||
      result.rows[0]?.read_only !== "on"
    )
      throw new Error("Database identity or read-only session mismatch");
    const schemas = await client.query(`
      select n.nspname as name,
             pg_get_userbyid(n.nspowner) as owner,
             coalesce((
               select string_agg(a.privilege_type, ',' order by a.privilege_type)
                 from aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
                where a.grantee = 0
             ), '') as public_privileges
        from pg_namespace n
       where n.nspname in ('public', 'drizzle')
       order by n.nspname
    `);
    const objects = await client.query(`
      select n.nspname as schema,
             c.relname as name,
             c.relkind as kind,
             pg_get_userbyid(c.relowner) as owner
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'drizzle')
         and c.relkind in ('r', 'p', 'S', 'v', 'm', 'f')
       order by n.nspname, c.relname
    `);
    const roles = await client.query(
      `
      select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
             rolcreaterole, rolreplication, rolbypassrls
        from pg_roles
       where rolname = any($1::text[])
       order by rolname
    `,
      [["neondb_owner", "home_os_migrator", "home_os_runtime"]],
    );
    const memberships = await client.query(
      `
      select pg_get_userbyid(m.member) as member,
             pg_get_userbyid(m.roleid) as granted_role,
             m.admin_option,
             m.inherit_option,
             m.set_option
        from pg_auth_members m
        join pg_roles member_role on member_role.oid = m.member
        join pg_roles granted_role on granted_role.oid = m.roleid
       where member_role.rolname = any($1::text[])
          or granted_role.rolname = any($1::text[])
       order by member, granted_role
    `,
      [["neondb_owner", "home_os_migrator", "home_os_runtime"]],
    );
    const defaults = await client.query(
      `
      select owner_role.rolname as owner,
             coalesce(n.nspname, '*') as schema,
             d.defaclobjtype as object_type,
             coalesce(grantee.rolname, 'PUBLIC') as grantee,
             acl.privilege_type
        from pg_default_acl d
        join pg_roles owner_role on owner_role.oid = d.defaclrole
        left join pg_namespace n on n.oid = d.defaclnamespace
        cross join lateral aclexplode(d.defaclacl) acl
        left join pg_roles grantee on grantee.oid = acl.grantee
       where owner_role.rolname = any($1::text[])
       order by owner, schema, object_type, grantee, privilege_type
    `,
      [["neondb_owner", "home_os_migrator", "home_os_runtime"]],
    );
    const databaseAcl = await client.query(
      "select datacl::text as acl from pg_database where datname = current_database()",
    );
    console.log(
      JSON.stringify({
        connected: true,
        authenticated: true,
        targetVerified: true,
        clientTlsVerified: true,
        ...result.rows[0],
        databaseAcl: databaseAcl.rows[0]?.acl,
        schemas: schemas.rows,
        applicationObjects: objects.rows,
        roleAttributes: roles.rows,
        roleMemberships: memberships.rows,
        defaultPrivileges: defaults.rows,
        schemaReadiness: "NOT VERIFIED",
      }),
    );
  } finally {
    await client.end();
  }
} catch {
  console.error(
    "Neon read-only verification failed; inspect target and credentials privately",
  );
  process.exitCode = 1;
}
