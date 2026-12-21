import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";
import { lstatSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { TLSSocket } from "node:tls";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import {
  acquireMigrationLock,
  inspectMigrationHistory,
  readBaselineArtifacts,
  releaseMigrationLock,
  writeFrozenMigrationFolder,
} from "./migration-safety";
import { isAllowedLocalMigrationTarget } from "./local-target";

const projectId = "dark-salad-15060996";
const orgId = "org-cool-pine-50159705";
const migrationFolder = resolve("packages/database/migrations");
const mode = process.env.TARGET ?? "local";

function parseProductionConfig(): Record<string, string> {
  const fileInfo = lstatSync("envs/.env.prod");
  if (
    !fileInfo.isFile() ||
    fileInfo.isSymbolicLink() ||
    (fileInfo.mode & 0o077) !== 0
  )
    throw new Error("Production environment file permissions are unsafe");
  const source = readFileSync("envs/.env.prod", "utf8");
  const values = parseEnv(source);
  const seen = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const item = line.trim();
    if (!item || item.startsWith("#")) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=/.exec(item);
    const key = match?.[1];
    if (!key || seen.has(key))
      throw new Error("Production configuration is invalid or ambiguous");
    seen.add(key);
  }
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function neonJson(config: Record<string, string>, args: string[]): unknown {
  const result = spawnSync(
    "pnpm",
    ["--silent", "exec", "neon", ...args, "--output", "json", "--no-analytics"],
    {
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, NEON_API_KEY: config.NEON_API_KEY },
    },
  );
  if (result.error || result.status !== 0)
    throw new Error("Neon target identity could not be verified");
  try {
    return JSON.parse(result.stdout) as unknown;
  } catch {
    throw new Error("Neon returned an invalid identity response");
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Neon identity response is invalid");
  return value as Record<string, unknown>;
}

function asList(value: unknown, key: string): Record<string, unknown>[] {
  const record = asRecord(value);
  const list = Array.isArray(record[key])
    ? record[key]
    : Array.isArray(value)
      ? value
      : null;
  if (!list?.every((item) => typeof item === "object" && item !== null))
    throw new Error("Neon endpoint identity is unavailable");
  return list as Record<string, unknown>[];
}

async function verifyProductionEndpoint(urlValue: string): Promise<void> {
  const config = parseProductionConfig();
  if (
    config.HOME_OS_ENV !== "production" ||
    config.NEON_PROJECT_ID !== projectId ||
    !config.NEON_API_KEY?.trim() ||
    !urlValue
  )
    throw new Error("Explicit production target configuration is incomplete");
  const url = new URL(urlValue);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname.endsWith(".neon.tech") ||
    url.hostname.includes("-pooler") ||
    (url.port !== "" && url.port !== "5432") ||
    url.pathname !== "/neondb" ||
    url.username !== "home_os_migrator" ||
    url.searchParams.get("sslmode") !== "verify-full" ||
    [...url.searchParams.keys()].some(
      (key) => !["sslmode", "channel_binding"].includes(key),
    ) ||
    url.hash
  )
    throw new Error("Production migration connection target rejected");

  const projectResponse = asRecord(
    neonJson(config, ["projects", "get", projectId]),
  );
  const project = asRecord(projectResponse.project ?? projectResponse);
  if (
    project.id !== projectId ||
    project.org_id !== orgId ||
    !String(project.pg_version).startsWith("18")
  )
    throw new Error(
      "Neon project identity or PostgreSQL major version mismatch",
    );
  const branchResponse = asRecord(
    neonJson(config, [
      "branches",
      "get",
      "production",
      "--project-id",
      projectId,
    ]),
  );
  const branch = asRecord(branchResponse.branch ?? branchResponse);
  if (branch.name !== "production" || typeof branch.id !== "string")
    throw new Error("Neon branch identity mismatch");
  const endpoints = asList(
    neonJson(config, ["api", `/projects/${projectId}/endpoints`]),
    "endpoints",
  );
  const endpoint = endpoints.find(
    (entry) => entry.host === url.hostname && entry.branch_id === branch.id,
  );
  if (endpoint?.type !== "read_write")
    throw new Error(
      "Neon endpoint is not correlated with the authorized production branch",
    );
}

async function connect(target: "local" | "production"): Promise<pg.Client> {
  const url =
    target === "production"
      ? parseProductionConfig().HOME_OS_ADMIN_DATABASE_URL
      : process.env.HOME_OS_ADMIN_DATABASE_URL;
  if (!url)
    throw new Error("Administrative database configuration is unavailable");
  if (target === "local" && !isAllowedLocalMigrationTarget(url))
    throw new Error("Local migration target rejected");
  if (target === "production") await verifyProductionEndpoint(url);
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 10000,
    statement_timeout: 60000,
    lock_timeout: 5000,
    application_name: "home-os-migration-runner",
  });
  await client.connect();
  try {
    const session = await client.query<{
      database: string;
      role: string;
      version: string;
    }>(
      "select current_database() as database, current_user as role, current_setting('server_version') as version",
    );
    const expectedRole =
      target === "production" ? "home_os_migrator" : "home_os_local";
    const major = Number(session.rows[0]?.version.split(".")[0]);
    if (
      session.rows[0]?.database !==
        (target === "production" ? "neondb" : new URL(url).pathname.slice(1)) ||
      session.rows[0]?.role !== expectedRole ||
      major !== 18
    )
      throw new Error(
        "Database identity, role, or PostgreSQL major version mismatch",
      );
    if (target === "production") {
      const stream = client.connection.stream as TLSSocket;
      if (stream.encrypted !== true || stream.authorized !== true)
        throw new Error("Database TLS certificate verification failed");
      const attrs = await client.query<{
        rolcanlogin: boolean;
        rolsuper: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
        rolreplication: boolean;
        rolbypassrls: boolean;
        memberships: number;
      }>(`
        select r.rolcanlogin,r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,
               (select count(*)::int from pg_auth_members m where m.member=r.oid) as memberships
          from pg_roles r where r.rolname=current_user
      `);
      const role = attrs.rows[0];
      if (
        !role?.rolcanlogin ||
        role?.rolsuper ||
        role?.rolcreatedb ||
        role?.rolcreaterole ||
        role?.rolreplication ||
        role?.rolbypassrls ||
        role?.memberships !== 0
      )
        throw new Error(
          "Production migration role does not match the approved privilege contract",
        );
      const schemas = await client.query<{
        name: string;
        owner: string;
        can_create: boolean;
        can_usage: boolean;
      }>(`
        select n.nspname as name,pg_get_userbyid(n.nspowner) as owner,
               has_schema_privilege(current_user,n.oid,'CREATE') as can_create,
               has_schema_privilege(current_user,n.oid,'USAGE') as can_usage
          from pg_namespace n where n.nspname in ('public','drizzle')
      `);
      const publicSchema = schemas.rows.find(
        (schema) => schema.name === "public",
      );
      const drizzleSchema = schemas.rows.find(
        (schema) => schema.name === "drizzle",
      );
      const databasePrivileges = await client.query<{
        can_create: boolean;
        can_connect: boolean;
      }>(
        "select has_database_privilege(current_user,current_database(),'CREATE') as can_create,has_database_privilege(current_user,current_database(),'CONNECT') as can_connect",
      );
      if (
        publicSchema?.owner !== "pg_database_owner" ||
        !publicSchema.can_create ||
        !drizzleSchema ||
        !["neondb_owner", "home_os_migrator"].includes(drizzleSchema.owner) ||
        !drizzleSchema.can_create ||
        !drizzleSchema.can_usage ||
        databasePrivileges.rows[0]?.can_create !== true ||
        databasePrivileges.rows[0]?.can_connect !== true
      )
        throw new Error(
          "Production schema or migration privileges differ from the approved contract",
        );
    }
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}

async function withLockedTarget<T>(
  target: "local" | "production",
  action: (client: pg.Client, artifactSetHash: string) => Promise<T>,
): Promise<T> {
  const artifacts = readBaselineArtifacts(migrationFolder);
  const client = await connect(target);
  let locked = false;
  let actionFailed = false;
  let actionError: unknown;
  let outcome: { value: T } | undefined;
  try {
    await acquireMigrationLock(client);
    locked = true;
    outcome = { value: await action(client, artifacts.artifactSetHash) };
  } catch (error) {
    actionFailed = true;
    actionError = error;
  } finally {
    let cleanupError: unknown;
    if (locked) {
      try {
        await releaseMigrationLock(client);
      } catch (error) {
        cleanupError = error;
      }
    }
    try {
      await client.end();
    } catch (error) {
      cleanupError ??= error;
    }
    if (!actionFailed && cleanupError !== undefined) {
      actionError = cleanupError;
    }
  }
  if (actionFailed || actionError !== undefined) throw actionError;
  if (!outcome)
    throw new Error("Migration operation completed without a result");
  return outcome.value;
}

export async function migrationStatus(
  target: "local" | "production",
): Promise<void> {
  const artifacts = readBaselineArtifacts(migrationFolder);
  try {
    await withLockedTarget(target, async (client) => {
      const state = await inspectMigrationHistory(
        client,
        artifacts,
        target === "production" ? "home_os_migrator" : "home_os_local",
      );
      console.log(
        JSON.stringify({
          target,
          state,
          migrations: artifacts.entries.map((entry) => entry.tag),
          migrationArtifactsSha256: artifacts.artifactSetHash,
        }),
      );
      if (
        [
          "DIVERGENT",
          "UNKNOWN_MIGRATION",
          "CHECKSUM_MISMATCH",
          "INVALID_ORDER",
          "UNAVAILABLE",
        ].includes(state)
      )
        process.exitCode = 1;
    });
  } catch {
    console.log(
      JSON.stringify({
        target,
        state: "UNAVAILABLE",
        migrations: artifacts.entries.map((entry) => entry.tag),
        migrationArtifactsSha256: artifacts.artifactSetHash,
      }),
    );
    process.exitCode = 1;
  }
}

export async function applyMigrations(
  target: "local" | "production",
): Promise<void> {
  const artifacts = readBaselineArtifacts(migrationFolder);
  await withLockedTarget(target, async (client, validatedHash) => {
    const state = await inspectMigrationHistory(
      client,
      artifacts,
      target === "production" ? "home_os_migrator" : "home_os_local",
    );
    if (state === "UP_TO_DATE") {
      console.log(
        JSON.stringify({
          target,
          state,
          applied: 0,
          migrationArtifactsSha256: validatedHash,
        }),
      );
      return;
    }
    if (state !== "UNINITIALIZED" && state !== "PENDING")
      throw new Error(
        `Migration apply requires an empty baseline state; received ${state}`,
      );
    const historyBefore =
      state === "PENDING"
        ? await client.query<{ count: string }>(
            "select count(*)::text as count from drizzle.__drizzle_migrations",
          )
        : { rows: [{ count: "0" }] };
    const appliedBefore = Number(historyBefore.rows[0]?.count ?? "0");
    const temp = mkdtempSync(join(tmpdir(), "home-os-migrations-"));
    const frozen = join(temp, "migrations");
    try {
      writeFrozenMigrationFolder(frozen, artifacts);
      const frozenArtifacts = readBaselineArtifacts(frozen);
      if (
        frozenArtifacts.hash !== artifacts.hash ||
        frozenArtifacts.artifactSetHash !== artifacts.artifactSetHash ||
        frozenArtifacts.journalHash !== artifacts.journalHash ||
        frozenArtifacts.snapshotHash !== artifacts.snapshotHash ||
        frozenArtifacts.entries.length !== artifacts.entries.length ||
        frozenArtifacts.entries.some((entry, index) => {
          const original = artifacts.entries[index];
          return (
            !original ||
            entry.tag !== original.tag ||
            entry.hash !== original.hash ||
            entry.snapshotHash !== original.snapshotHash
          );
        })
      )
        throw new Error("Frozen migration artifact integrity check failed");
      const before = await client.query<{ present: boolean }>(
        "select to_regclass('public.application_metadata') is not null as present",
      );
      if (appliedBefore === 0 && before.rows[0]?.present)
        throw new Error("Baseline object exists without migration history");
      await migrate(drizzle(client), {
        migrationsFolder: frozen,
        migrationsSchema: "drizzle",
      });
      const afterState = await inspectMigrationHistory(
        client,
        artifacts,
        target === "production" ? "home_os_migrator" : "home_os_local",
      );
      if (afterState !== "UP_TO_DATE")
        throw new Error(`Post-migration verification failed: ${afterState}`);
      console.log(
        JSON.stringify({
          target,
          state: afterState,
          applied: artifacts.entries.length - appliedBefore,
          migrations: artifacts.entries
            .slice(appliedBefore)
            .map((entry) => entry.tag),
          migrationArtifactsSha256: validatedHash,
          lock: "acquired-and-released",
        }),
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
}

async function main(): Promise<void> {
  if (mode !== "local" && mode !== "production")
    throw new Error("TARGET must be local or production");
  const operation = process.env.OPERATION ?? "migrate";
  if (operation === "status") await migrationStatus(mode);
  else if (operation === "migrate") {
    if (mode === "production" && process.env.APPLY !== "yes")
      throw new Error("Production baseline requires explicit APPLY=yes");
    await applyMigrations(mode);
  } else throw new Error("Unsupported migration operation");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    const failure = error as { code?: unknown; message?: unknown };
    const message =
      typeof failure.message === "string"
        ? failure.message
            .replace(/postgres(?:ql)?:\/\/\S+/gi, "[connection redacted]")
            .replace(/(password|token|secret)[=: ]+\S+/gi, "$1=[redacted]")
            .slice(0, 180)
        : "unknown error";
    const code =
      typeof failure.code === "string" && /^[0-9A-Z]{5}$/.test(failure.code)
        ? ` (SQLSTATE ${failure.code})`
        : "";
    console.error(
      `Migration operation failed closed (${message})${code}; inspect target state through an authorized read-only path before retrying.`,
    );
    process.exitCode = 1;
  });
}
