import { createHash } from "node:crypto";
import {
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import type { Client } from "pg";

export const MIGRATION_LOCK_ID = 104329771;
export const BASELINE_TAG = "0000_last_wonder_man";
export const BASELINE_WHEN = 1797303484106;
const EXPECTED_BASELINE_SQL = `CREATE TABLE "application_metadata" (\n\t"key" text PRIMARY KEY NOT NULL,\n\t"format_version" integer NOT NULL\n);\n`;

export type MigrationState =
  | "UNINITIALIZED"
  | "UP_TO_DATE"
  | "PENDING"
  | "DIVERGENT"
  | "UNKNOWN_MIGRATION"
  | "CHECKSUM_MISMATCH"
  | "INVALID_ORDER"
  | "UNAVAILABLE";

export interface BaselineArtifacts {
  readonly entries: readonly {
    readonly tag: string;
    readonly when: number;
    readonly sql: string;
    readonly hash: string;
    readonly snapshotName: string;
    readonly snapshot: string;
    readonly snapshotHash: string;
  }[];
  readonly sql: string;
  readonly hash: string;
  readonly journalHash: string;
  readonly snapshotHash: string;
  /** Digest of ordered journal, migration SQL and snapshot artifact checksums. */
  readonly artifactSetHash: string;
  readonly snapshot: string;
  readonly journal: string;
  readonly when: number;
}

const sha256 = (value: string | Buffer): string =>
  createHash("sha256").update(value).digest("hex");

export function readBaselineArtifacts(folder: string): BaselineArtifacts {
  const journalPath = join(folder, "meta", "_journal.json");
  const journalRaw = readFileSync(journalPath);
  const journal = JSON.parse(journalRaw.toString()) as {
    version?: string;
    dialect?: string;
    entries?: Array<{
      idx?: number;
      version?: string;
      when?: number;
      tag?: string;
      breakpoints?: boolean;
    }>;
  };
  const sqlFiles = readdirSync(folder).filter((name) => name.endsWith(".sql"));
  const snapshots = readdirSync(join(folder, "meta")).filter((name) =>
    name.endsWith("_snapshot.json"),
  );
  if (
    journal.version !== "7" ||
    journal.dialect !== "postgresql" ||
    !Array.isArray(journal.entries) ||
    journal.entries.length < 1 ||
    sqlFiles.length !== journal.entries.length ||
    snapshots.length !== journal.entries.length
  ) {
    throw new Error(
      "Migration artifacts do not match the authorized migration journal",
    );
  }
  const entries: BaselineArtifacts["entries"][number][] = [];
  let previousSnapshotId: string | undefined;
  for (const [index, entry] of journal.entries.entries()) {
    if (
      entry?.idx !== index ||
      entry.version !== "7" ||
      typeof entry.tag !== "string" ||
      !/^\d{4}_[a-z0-9_]+$/.test(entry.tag) ||
      !entry.tag.startsWith(`${String(index).padStart(4, "0")}_`) ||
      typeof entry.when !== "number" ||
      !Number.isSafeInteger(entry.when) ||
      (index > 0 && entry.when <= (journal.entries[index - 1]?.when ?? 0)) ||
      entry.breakpoints !== true
    )
      throw new Error("Migration journal has an invalid ordered entry");
    if (
      index === 0 &&
      (entry.tag !== BASELINE_TAG || entry.when !== BASELINE_WHEN)
    )
      throw new Error("The applied baseline identity is immutable");
    const sqlName = `${entry.tag}.sql`;
    const snapshotName = `${String(index).padStart(4, "0")}_snapshot.json`;
    if (!sqlFiles.includes(sqlName) || !snapshots.includes(snapshotName))
      throw new Error("Migration journal references missing artifacts");
    const sqlPath = join(folder, sqlName);
    const snapshotPath = join(folder, "meta", snapshotName);
    if (!statSync(sqlPath).isFile() || !statSync(snapshotPath).isFile())
      throw new Error("Migration artifact is not a regular file");
    const sqlBuffer = readFileSync(sqlPath);
    const sql = sqlBuffer.toString("utf8");
    const snapshotRaw = readFileSync(snapshotPath);
    const snapshot = JSON.parse(snapshotRaw.toString("utf8")) as {
      id?: string;
      prevId?: string;
      version?: string;
      dialect?: string;
    };
    if (
      snapshot.version !== "7" ||
      snapshot.dialect !== "postgresql" ||
      typeof snapshot.id !== "string" ||
      typeof snapshot.prevId !== "string" ||
      (index > 0 && snapshot.prevId !== previousSnapshotId)
    )
      throw new Error("Migration snapshots do not form an ordered chain");
    if (index === 0 && sql !== EXPECTED_BASELINE_SQL)
      throw new Error(
        "Authorized baseline SQL changed from the reviewed schema",
      );
    entries.push({
      tag: entry.tag as string,
      when: entry.when as number,
      sql,
      hash: sha256(sqlBuffer),
      snapshotName,
      snapshot: snapshotRaw.toString("utf8"),
      snapshotHash: sha256(snapshotRaw),
    });
    previousSnapshotId = snapshot.id;
  }
  if (
    sqlFiles.some(
      (name) => !entries.some((entry) => `${entry.tag}.sql` === name),
    ) ||
    snapshots.some(
      (name) => !entries.some((entry) => entry.snapshotName === name),
    )
  )
    throw new Error("Migration folder contains unreferenced artifacts");
  const baseline = entries[0];
  if (!baseline) throw new Error("Authorized baseline is missing");
  const baselineSnapshot = JSON.parse(baseline.snapshot) as {
    id?: string;
    prevId?: string;
    version?: string;
    dialect?: string;
    tables?: Record<string, Record<string, unknown>>;
  };
  const table = baselineSnapshot.tables?.["public.application_metadata"] as
    | {
        name?: string;
        schema?: string;
        columns?: Record<
          string,
          { type?: string; primaryKey?: boolean; notNull?: boolean }
        >;
      }
    | undefined;
  const columns = table?.columns;
  if (
    baselineSnapshot.version !== "7" ||
    baselineSnapshot.dialect !== "postgresql" ||
    !baselineSnapshot.id ||
    !baselineSnapshot.prevId ||
    Object.keys(baselineSnapshot.tables ?? {}).length !== 1 ||
    table?.name !== "application_metadata" ||
    table.schema !== "" ||
    Object.keys(columns ?? {})
      .sort()
      .join(",") !== "format_version,key" ||
    columns?.key?.type !== "text" ||
    columns.key.primaryKey !== true ||
    columns.key.notNull !== true ||
    columns.format_version?.type !== "integer" ||
    columns.format_version.notNull !== true
  ) {
    throw new Error(
      "Migration snapshot does not describe the authorized baseline",
    );
  }
  const artifactSetHash = sha256(
    JSON.stringify({
      journalHash: sha256(journalRaw),
      migrations: entries.map((entry) => ({
        tag: entry.tag,
        when: entry.when,
        sqlHash: entry.hash,
        snapshotName: entry.snapshotName,
        snapshotHash: entry.snapshotHash,
      })),
    }),
  );
  return {
    entries,
    sql: baseline.sql,
    hash: baseline.hash,
    journalHash: sha256(journalRaw),
    snapshotHash: baseline.snapshotHash,
    artifactSetHash,
    snapshot: baseline.snapshot,
    journal: journalRaw.toString("utf8"),
    when: baseline.when,
  };
}

export function writeFrozenMigrationFolder(
  parent: string,
  artifacts: BaselineArtifacts,
): void {
  mkdirSync(join(parent, "meta"), { recursive: true, mode: 0o700 });
  for (const entry of artifacts.entries) {
    writeFileSync(join(parent, `${entry.tag}.sql`), entry.sql, {
      mode: 0o600,
      flag: "wx",
    });
    writeFileSync(join(parent, "meta", entry.snapshotName), entry.snapshot, {
      mode: 0o600,
      flag: "wx",
    });
  }
  writeFileSync(join(parent, "meta", "_journal.json"), artifacts.journal, {
    mode: 0o600,
    flag: "wx",
  });
}

export async function acquireMigrationLock(client: Client): Promise<void> {
  await client.query("SET lock_timeout = '5s'");
  await client.query("SET statement_timeout = '60s'");
  const result = await client.query<{ acquired: boolean }>(
    "select pg_try_advisory_lock($1) as acquired",
    [MIGRATION_LOCK_ID],
  );
  if (result.rows[0]?.acquired !== true)
    throw new Error("Migration lock is held");
}

export async function releaseMigrationLock(client: Client): Promise<void> {
  const result = await client.query<{ released: boolean }>(
    "select pg_advisory_unlock($1) as released",
    [MIGRATION_LOCK_ID],
  );
  if (result.rows[0]?.released !== true)
    throw new Error("Migration lock release was not confirmed");
}

export async function inspectBaselineSchema(
  client: Client,
  expectedOwner: string,
  allowAdditionalTables = false,
): Promise<{ initialized: boolean; detail: string }> {
  const schemas = await client.query<{ name: string; owner: string }>(`
    select n.nspname as name, pg_get_userbyid(n.nspowner) as owner
      from pg_namespace n where n.nspname in ('public', 'drizzle') order by n.nspname
  `);
  if (
    !schemas.rows.some((row) => row.name === "public") ||
    !schemas.rows.some((row) => row.name === "drizzle")
  )
    throw new Error("Expected public and drizzle schemas are required");
  const publicSchemaOwner = schemas.rows.find(
    (row) => row.name === "public",
  )?.owner;
  const migrationSchemaOwner = schemas.rows.find(
    (row) => row.name === "drizzle",
  )?.owner;
  if (
    publicSchemaOwner !== "pg_database_owner" ||
    !["neondb_owner", expectedOwner].includes(migrationSchemaOwner ?? "")
  )
    throw new Error(
      "Managed schema ownership differs from the approved contract",
    );
  const objects = await client.query<{
    schema_name: string;
    name: string;
    kind: string;
    owner: string;
  }>(`
    select n.nspname as schema_name, c.relname as name, c.relkind as kind,
           pg_get_userbyid(c.relowner) as owner
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname in ('public','drizzle')
       and c.relkind in ('r','p','S','v','m','f')
     order by n.nspname,c.relname
  `);
  const appRelations = objects.rows.filter(
    (row) => row.schema_name === "public",
  );
  const baselineRelation = appRelations.find(
    (row) => row.name === "application_metadata",
  );
  const additionalRelations = appRelations.filter(
    (row) => row.name !== "application_metadata",
  );
  const migration = objects.rows.find(
    (row) =>
      row.schema_name === "drizzle" && row.name === "__drizzle_migrations",
  );
  const unexpectedDrizzle = objects.rows.filter(
    (row) =>
      row.schema_name === "drizzle" && row.name !== "__drizzle_migrations",
  );
  if (appRelations.length === 0 && !migration && unexpectedDrizzle.length === 0)
    return { initialized: false, detail: "pre-baseline schema is empty" };
  if (
    baselineRelation?.kind !== "r" ||
    baselineRelation.owner !== expectedOwner ||
    (!allowAdditionalTables && additionalRelations.length > 0) ||
    additionalRelations.some((row) => row.owner !== expectedOwner)
  )
    throw new Error(
      "Application schema contains unexpected objects or ownership",
    );
  if (
    migration?.kind !== "r" ||
    migration.owner !== expectedOwner ||
    unexpectedDrizzle.length !== 1 ||
    unexpectedDrizzle[0]?.name !== "__drizzle_migrations_id_seq" ||
    unexpectedDrizzle[0]?.kind !== "S" ||
    unexpectedDrizzle[0]?.owner !== expectedOwner
  )
    throw new Error(
      "Drizzle history schema contains unexpected objects or ownership",
    );
  const columns = await client.query<{
    name: string;
    type: string;
    not_null: boolean;
    default_value: string | null;
  }>(`
    select a.attname as name, format_type(a.atttypid,a.atttypmod) as type,
           a.attnotnull as not_null, pg_get_expr(d.adbin,d.adrelid) as default_value
      from pg_attribute a join pg_class c on c.oid=a.attrelid
      join pg_namespace n on n.oid=c.relnamespace
      left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
     where n.nspname='public' and c.relname='application_metadata'
       and a.attnum>0 and not a.attisdropped order by a.attnum
  `);
  if (
    JSON.stringify(columns.rows) !==
    JSON.stringify([
      { name: "key", type: "text", not_null: true, default_value: null },
      {
        name: "format_version",
        type: "integer",
        not_null: true,
        default_value: null,
      },
    ])
  )
    throw new Error(
      "application_metadata columns differ from the authorized baseline",
    );
  const pkeys = await client.query<{ columns: string }>(`
    select array_agg(a.attname order by k.ordinality)::text as columns
      from pg_constraint con
      join pg_class c on c.oid=con.conrelid
      join pg_namespace n on n.oid=c.relnamespace
      join unnest(con.conkey) with ordinality k(attnum,ordinality) on true
      join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum
     where n.nspname='public' and c.relname='application_metadata' and con.contype='p'
     group by con.oid
  `);
  if (pkeys.rows.length !== 1 || pkeys.rows[0]?.columns !== "{key}")
    throw new Error(
      "application_metadata primary key differs from the baseline",
    );
  const constraints = await client.query<{
    primary_keys: string;
    not_nulls: string;
    other: string;
  }>(`
    select count(*) filter (where con.contype='p')::text as primary_keys,
           count(*) filter (where con.contype='n')::text as not_nulls,
           count(*) filter (where con.contype not in ('p','n'))::text as other
      from pg_constraint con
      join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
     where n.nspname='public' and c.relname='application_metadata'
  `);
  if (
    constraints.rows[0]?.primary_keys !== "1" ||
    constraints.rows[0]?.not_nulls !== "2" ||
    constraints.rows[0]?.other !== "0"
  )
    throw new Error("application_metadata has unexpected constraints");
  const appIndexes = await client.query<{
    name: string;
    unique: boolean;
    primary: boolean;
    columns: string;
  }>(`
    select index_class.relname as name,idx.indisunique as unique,idx.indisprimary as primary,
           array_agg(att.attname order by keys.ordinality)::text as columns
      from pg_index idx
      join pg_class table_class on table_class.oid=idx.indrelid
      join pg_namespace n on n.oid=table_class.relnamespace
      join pg_class index_class on index_class.oid=idx.indexrelid
      join unnest(idx.indkey) with ordinality keys(attnum,ordinality) on true
      join pg_attribute att on att.attrelid=table_class.oid and att.attnum=keys.attnum
     where n.nspname='public' and table_class.relname='application_metadata'
     group by index_class.relname,idx.indisunique,idx.indisprimary
  `);
  if (
    appIndexes.rows.length !== 1 ||
    appIndexes.rows[0]?.name !== "application_metadata_pkey" ||
    appIndexes.rows[0]?.unique !== true ||
    appIndexes.rows[0]?.primary !== true ||
    appIndexes.rows[0]?.columns !== "{key}"
  )
    throw new Error("application_metadata indexes differ from the baseline");
  const history = await client.query<{
    id: number;
    hash: string;
    created_at: string;
  }>(
    "select id, hash, created_at::text from drizzle.__drizzle_migrations order by created_at,id",
  );
  const historyColumns = await client.query<{
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }>(`
    select column_name,data_type,is_nullable,column_default from information_schema.columns
     where table_schema='drizzle' and table_name='__drizzle_migrations'
     order by ordinal_position
  `);
  const expectedHistoryColumns = [
    {
      column_name: "id",
      data_type: "integer",
      is_nullable: "NO",
      column_default:
        "nextval('drizzle.__drizzle_migrations_id_seq'::regclass)",
    },
    {
      column_name: "hash",
      data_type: "text",
      is_nullable: "NO",
      column_default: null,
    },
    {
      column_name: "created_at",
      data_type: "bigint",
      is_nullable: "YES",
      column_default: null,
    },
  ];
  if (
    historyColumns.rows.length !== expectedHistoryColumns.length ||
    historyColumns.rows.some((column, index) => {
      const expected = expectedHistoryColumns[index];
      return (
        !expected ||
        column.column_name !== expected.column_name ||
        column.data_type !== expected.data_type ||
        column.is_nullable !== expected.is_nullable ||
        (index === 0
          ? !column.column_default?.includes("__drizzle_migrations_id_seq")
          : column.column_default !== null)
      );
    })
  )
    throw new Error(
      `Drizzle history columns mismatch: ${historyColumns.rows.map((column) => `${column.column_name}:${column.data_type}:${column.is_nullable}:${column.column_default?.slice(0, 24) ?? "none"}`).join("|")}`,
    );
  const historyConstraints = await client.query<{
    primary_keys: string;
    not_nulls: string;
    other: string;
  }>(`
    select count(*) filter (where contype='p')::text as primary_keys,
           count(*) filter (where contype='n')::text as not_nulls,
           count(*) filter (where contype not in ('p','n'))::text as other
      from pg_constraint con where con.conrelid='drizzle.__drizzle_migrations'::regclass
  `);
  const historyIndexes = await client.query<{
    name: string;
    primary: boolean;
    columns: string;
  }>(`
    select index_class.relname as name,idx.indisprimary as primary,
           array_agg(att.attname order by keys.ordinality)::text as columns
      from pg_index idx
      join pg_class table_class on table_class.oid=idx.indrelid
      join pg_class index_class on index_class.oid=idx.indexrelid
      join unnest(idx.indkey) with ordinality keys(attnum,ordinality) on true
      join pg_attribute att on att.attrelid=table_class.oid and att.attnum=keys.attnum
     where table_class.oid='drizzle.__drizzle_migrations'::regclass
     group by index_class.relname,idx.indisprimary
  `);
  if (
    historyConstraints.rows[0]?.primary_keys !== "1" ||
    historyConstraints.rows[0]?.not_nulls !== "2" ||
    historyConstraints.rows[0]?.other !== "0" ||
    historyIndexes.rows.length !== 1 ||
    historyIndexes.rows[0]?.name !== "__drizzle_migrations_pkey" ||
    historyIndexes.rows[0]?.primary !== true ||
    historyIndexes.rows[0]?.columns !== "{id}"
  )
    throw new Error(
      "Drizzle migration history constraints or indexes differ from the runner contract",
    );
  return {
    initialized: true,
    detail: `application schema present (${history.rows.length} history rows)`,
  };
}

async function inspectEmptyBaseline(
  client: Client,
  allowEmptyHistory = false,
): Promise<boolean> {
  const result = await client.query<{
    schema_name: string;
    name: string;
    kind: string;
  }>(`
    select n.nspname as schema_name,c.relname as name,c.relkind as kind
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname in ('public','drizzle') and c.relkind in ('r','p','S','v','m','f')
     order by n.nspname,c.relname
  `);
  if (!allowEmptyHistory) return result.rows.length === 0;
  const allowedEmptyHistory = new Set([
    "__drizzle_migrations",
    "__drizzle_migrations_id_seq",
  ]);
  return (
    result.rows.every(
      (row) =>
        row.schema_name === "drizzle" && allowedEmptyHistory.has(row.name),
    ) &&
    result.rows.some(
      (row) =>
        row.schema_name === "drizzle" && row.name === "__drizzle_migrations",
    )
  );
}

async function isEmptyDrizzleHistoryValid(
  client: Client,
  expectedOwner: string,
): Promise<boolean> {
  const owner = await client
    .query<{ owner: string }>(`
    select pg_get_userbyid(c.relowner) as owner from pg_class c
      where c.oid='drizzle.__drizzle_migrations'::regclass
  `)
    .catch(() => null);
  if (owner?.rows[0]?.owner !== expectedOwner) return false;
  const columns = await client.query<{
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }>(`
    select column_name,data_type,is_nullable,column_default from information_schema.columns
     where table_schema='drizzle' and table_name='__drizzle_migrations' order by ordinal_position
  `);
  const expected = [
    {
      column_name: "id",
      data_type: "integer",
      is_nullable: "NO",
      column_default:
        "nextval('drizzle.__drizzle_migrations_id_seq'::regclass)",
    },
    {
      column_name: "hash",
      data_type: "text",
      is_nullable: "NO",
      column_default: null,
    },
    {
      column_name: "created_at",
      data_type: "bigint",
      is_nullable: "YES",
      column_default: null,
    },
  ];
  if (
    columns.rows.length !== expected.length ||
    columns.rows.some((column, index) => {
      const expectedColumn = expected[index];
      return (
        !expectedColumn ||
        column.column_name !== expectedColumn.column_name ||
        column.data_type !== expectedColumn.data_type ||
        column.is_nullable !== expectedColumn.is_nullable ||
        (index === 0
          ? !column.column_default?.includes("__drizzle_migrations_id_seq")
          : column.column_default !== null)
      );
    })
  )
    return false;
  const constraints = await client.query<{
    primary_keys: string;
    not_nulls: string;
    other: string;
  }>(`
    select count(*) filter (where contype='p')::text as primary_keys,
           count(*) filter (where contype='n')::text as not_nulls,
           count(*) filter (where contype not in ('p','n'))::text as other
      from pg_constraint con
      where con.conrelid='drizzle.__drizzle_migrations'::regclass
  `);
  return (
    constraints.rows[0]?.primary_keys === "1" &&
    constraints.rows[0]?.not_nulls === "2" &&
    constraints.rows[0]?.other === "0"
  );
}

export async function inspectMigrationHistory(
  client: Client,
  artifacts: BaselineArtifacts,
  expectedOwner = "home_os_migrator",
): Promise<MigrationState> {
  const exists = await client.query<{ present: boolean }>(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as present",
  );
  if (!exists.rows[0]?.present) {
    return (await inspectEmptyBaseline(client)) ? "UNINITIALIZED" : "DIVERGENT";
  }
  const columns = await client.query<{
    column_name: string;
    data_type: string;
  }>(`
    select column_name,data_type from information_schema.columns
     where table_schema='drizzle' and table_name='__drizzle_migrations'
     order by ordinal_position
  `);
  if (
    columns.rows
      .map((row) => `${row.column_name}:${row.data_type}`)
      .join(",") !== "id:integer,hash:text,created_at:bigint"
  )
    return "DIVERGENT";
  const rows = await client.query<{
    id: number;
    hash: string;
    created_at: string;
  }>(
    "select id,hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id",
  );
  if (!rows.rows.length) {
    if (
      !(await inspectEmptyBaseline(client, true)) ||
      !(await isEmptyDrizzleHistoryValid(client, expectedOwner))
    )
      return "DIVERGENT";
    return "PENDING";
  }
  if (rows.rows.length > artifacts.entries.length) return "UNKNOWN_MIGRATION";
  for (const [index, row] of rows.rows.entries()) {
    const expected = artifacts.entries[index];
    if (!expected || row.id !== index + 1) return "INVALID_ORDER";
    if (Number(row.created_at) !== expected.when) return "UNKNOWN_MIGRATION";
    if (row.hash !== expected.hash) return "CHECKSUM_MISMATCH";
  }
  if (rows.rows.length < artifacts.entries.length) {
    if (rows.rows.length > 0) {
      try {
        await inspectBaselineSchema(
          client,
          expectedOwner,
          artifacts.entries.length > 1,
        );
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          typeof error.code === "string"
        )
          throw error;
        return "DIVERGENT";
      }
    }
    return "PENDING";
  }
  try {
    await inspectBaselineSchema(
      client,
      expectedOwner,
      artifacts.entries.length > 1,
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
    )
      throw error;
    return "DIVERGENT";
  }
  return "UP_TO_DATE";
}
