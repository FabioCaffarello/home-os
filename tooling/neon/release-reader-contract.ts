import type { Client } from "pg";

export interface ReleaseReaderPrivilegeReport {
  readonly roleAttributes: boolean;
  readonly noRoleMemberships: boolean;
  readonly migrationHistoryReadable: boolean;
  readonly migrationHistoryReadOnly: boolean;
  readonly publicSchemaResolvable: boolean;
  readonly noDatabaseCreate: boolean;
  readonly noSchemaCreate: boolean;
  readonly noBusinessTableAccess: boolean;
  readonly noBusinessSequenceAccess: boolean;
  readonly noBusinessFunctionExecution: boolean;
}

export async function inspectReleaseReaderPrivileges(
  client: Pick<Client, "query">,
): Promise<ReleaseReaderPrivilegeReport> {
  const result = await client.query<ReleaseReaderPrivilegeReport>(`
    WITH history AS (
      SELECT namespace.oid AS namespace_oid, relation.oid AS relation_oid
        FROM pg_namespace namespace
        JOIN pg_class relation ON relation.relnamespace = namespace.oid
       WHERE namespace.nspname = 'drizzle'
         AND relation.relname = '__drizzle_migrations'
         AND relation.relkind IN ('r', 'p')
    ), release_role_attributes AS (
      SELECT oid, rolcanlogin, rolinherit, rolsuper, rolcreatedb,
             rolcreaterole, rolreplication, rolbypassrls
        FROM pg_roles
       WHERE rolname = current_user
    )
    SELECT
      coalesce((SELECT rolcanlogin AND NOT rolinherit AND NOT rolsuper AND
                       NOT rolcreatedb AND NOT rolcreaterole AND
                       NOT rolreplication AND NOT rolbypassrls
                  FROM release_role_attributes), false) AS "roleAttributes",
      NOT EXISTS (
        SELECT 1
          FROM pg_auth_members membership
          JOIN pg_roles member ON member.oid = membership.member
         WHERE member.rolname = current_user
      ) AS "noRoleMemberships",
      EXISTS (SELECT 1 FROM history
               WHERE has_schema_privilege(current_user, namespace_oid, 'USAGE')
                 AND has_table_privilege(current_user, relation_oid, 'SELECT'))
        AS "migrationHistoryReadable",
      NOT EXISTS (
        SELECT 1 FROM history
         WHERE has_schema_privilege(current_user, namespace_oid, 'CREATE') OR
               has_table_privilege(current_user, relation_oid, 'INSERT') OR
               has_table_privilege(current_user, relation_oid, 'UPDATE') OR
               has_table_privilege(current_user, relation_oid, 'DELETE') OR
               has_table_privilege(current_user, relation_oid, 'TRUNCATE') OR
               has_table_privilege(current_user, relation_oid, 'REFERENCES') OR
               has_table_privilege(current_user, relation_oid, 'TRIGGER')
      ) AS "migrationHistoryReadOnly",
      has_schema_privilege(current_user, 'public', 'USAGE')
        AS "publicSchemaResolvable",
      NOT has_database_privilege(current_user, current_database(), 'CREATE')
        AS "noDatabaseCreate",
      NOT has_schema_privilege(current_user, 'public', 'CREATE') AND
      NOT EXISTS (SELECT 1 FROM history
                   WHERE has_schema_privilege(current_user, namespace_oid, 'CREATE'))
        AS "noSchemaCreate",
      NOT EXISTS (
        SELECT 1
          FROM pg_class relation
          JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
         WHERE namespace.nspname = 'public'
           AND relation.relkind IN ('r', 'p', 'v', 'm')
           AND (has_table_privilege(current_user, relation.oid, 'SELECT') OR
                has_table_privilege(current_user, relation.oid, 'INSERT') OR
                has_table_privilege(current_user, relation.oid, 'UPDATE') OR
                has_table_privilege(current_user, relation.oid, 'DELETE') OR
                has_table_privilege(current_user, relation.oid, 'TRUNCATE') OR
                has_table_privilege(current_user, relation.oid, 'REFERENCES') OR
                has_table_privilege(current_user, relation.oid, 'TRIGGER'))
      ) AS "noBusinessTableAccess",
      NOT EXISTS (
        SELECT 1
          FROM pg_class relation
          JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
         WHERE namespace.nspname = 'public'
           AND relation.relkind = 'S'
           AND (has_sequence_privilege(current_user, relation.oid, 'USAGE') OR
                has_sequence_privilege(current_user, relation.oid, 'SELECT') OR
                has_sequence_privilege(current_user, relation.oid, 'UPDATE'))
      ) AS "noBusinessSequenceAccess",
      NOT EXISTS (
        SELECT 1
          FROM pg_proc procedure
          JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
         WHERE namespace.nspname = 'public'
           AND has_function_privilege(current_user, procedure.oid, 'EXECUTE')
      ) AS "noBusinessFunctionExecution"
  `);

  return (
    result.rows[0] ?? {
      roleAttributes: false,
      noRoleMemberships: false,
      migrationHistoryReadable: false,
      migrationHistoryReadOnly: false,
      noDatabaseCreate: false,
      noSchemaCreate: false,
      noBusinessTableAccess: false,
      noBusinessSequenceAccess: false,
      noBusinessFunctionExecution: false,
      publicSchemaResolvable: false,
    }
  );
}

export async function verifyReleaseReaderPrivileges(
  client: Pick<Client, "query">,
): Promise<boolean> {
  const report = await inspectReleaseReaderPrivileges(client);
  return Object.values(report).every((value) => value === true);
}
