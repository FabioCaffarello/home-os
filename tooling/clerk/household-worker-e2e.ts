import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmod, readFile, unlink, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";
import {
  enableProvisionedRoleLogins,
  provisionRoles,
  temporaryRolePasswords,
  type RoleProvisioningTarget,
} from "../neon/roles.mjs";
import { isAllowedLocalMigrationTarget } from "../../packages/database/src/local-target";

const execFileAsync = promisify(execFile);
const appConfigPath = "apps/web/wrangler.local.jsonc";

function validateRunId(value: string): string {
  if (!/^[a-f0-9]{32}$/.test(value))
    throw new Error("An isolated local E2E run identifier is required");
  return value;
}

function databaseUrl(baseUrl: string, database: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

export class HouseholdWorkerE2eDatabase {
  readonly databaseName: string;
  readonly marker: string;
  readonly roleTarget: RoleProvisioningTarget;
  runtimeConnectionString = "";
  private createdDatabase = false;
  private provisionedRoles = false;
  private temporaryConfig: string | undefined;

  constructor(
    readonly runId: string,
    readonly administrativeUrl: string,
    readonly subjects: readonly string[],
  ) {
    validateRunId(runId);
    if (
      !isAllowedLocalMigrationTarget(administrativeUrl) ||
      new URL(administrativeUrl).pathname !== "/home_os_f0_test"
    )
      throw new Error(
        "E2E administration requires the isolated local test database",
      );
    if (
      subjects.some(
        (subject) =>
          subject.length === 0 ||
          subject.length > 255 ||
          subject.trim() !== subject,
      ) ||
      new Set(subjects).size !== subjects.length
    )
      throw new Error("Synthetic Clerk subjects are invalid or duplicated");

    this.databaseName = `home_os_migration_${runId}`;
    this.marker = `home-os-clerk-worker-e2e:${runId}`;
    this.roleTarget = {
      database: this.databaseName,
      admin: "home_os_local",
      migrator: `home_os_f0_m_${runId}`,
      runtime: `home_os_f0_r_${runId}`,
    };
  }

  async prepare(): Promise<void> {
    const admin = new pg.Client({
      connectionString: this.administrativeUrl,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      application_name: "home-os-clerk-worker-e2e-admin",
    });
    await admin.connect();
    try {
      const identity = await admin.query<{
        database: string;
        role: string;
        version: string;
      }>(
        "select current_database() as database, current_user as role, current_setting('server_version') as version",
      );
      if (
        identity.rows[0]?.database !== "home_os_f0_test" ||
        identity.rows[0]?.role !== "home_os_local" ||
        Number(identity.rows[0]?.version.split(".")[0]) !== 18
      )
        throw new Error("Local E2E administration target identity mismatch");

      const existing = await admin.query(
        "select 1 from pg_database where datname = $1",
        [this.databaseName],
      );
      if (existing.rows[0])
        throw new Error("Refusing to reuse a pre-existing E2E database");
      await admin.query(
        `create database ${pg.escapeIdentifier(this.databaseName)}`,
      );
      this.createdDatabase = true;
      await admin.query(
        `comment on database ${pg.escapeIdentifier(this.databaseName)} is '${this.marker}'`,
      );
    } finally {
      await admin.end();
    }

    const targetUrl = databaseUrl(this.administrativeUrl, this.databaseName);
    let stage = "versioned migrations";
    try {
      const passwords = temporaryRolePasswords();
      const bootstrapClient = new pg.Client({
        connectionString: targetUrl,
        connectionTimeoutMillis: 5000,
        statement_timeout: 10000,
        application_name: "home-os-clerk-worker-e2e-bootstrap",
      });
      await bootstrapClient.connect();
      try {
        await provisionRoles(bootstrapClient, this.roleTarget, passwords);
        this.provisionedRoles = true;
      } finally {
        await bootstrapClient.end();
      }

      await execFileAsync(
        "pnpm",
        ["exec", "tsx", "packages/database/src/migrate.ts"],
        {
          timeout: 60000,
          maxBuffer: 2 * 1024 * 1024,
          env: {
            ...process.env,
            HOME_OS_ADMIN_DATABASE_URL: targetUrl,
            TARGET: "local",
            OPERATION: "migrate",
          },
        },
      );

      const roleClient = new pg.Client({
        connectionString: targetUrl,
        connectionTimeoutMillis: 5000,
        statement_timeout: 10000,
        application_name: "home-os-clerk-worker-e2e-roles",
      });
      await roleClient.connect();
      try {
        // The supported migration runner connects as the local administrator.
        // In this disposable database only, transfer the managed objects to
        // the role that owns them in a normally provisioned environment before
        // applying the unchanged runtime grant contract.
        stage = "isolated migration ownership setup";
        await roleClient.query("BEGIN");
        try {
          await roleClient.query(
            `ALTER SCHEMA drizzle OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query(
            `ALTER TABLE drizzle.__drizzle_migrations OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          for (const table of [
            "application_metadata",
            "application_user",
            "household",
            "household_membership",
            "household_onboarding",
          ]) {
            await roleClient.query(
              `ALTER TABLE public.${pg.escapeIdentifier(table)} OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
            );
          }
          await roleClient.query(
            `ALTER FUNCTION public.lock_active_application_user(uuid) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query("COMMIT");
        } catch (error) {
          await roleClient.query("ROLLBACK").catch(() => {});
          throw error;
        }

        stage = "least-privilege runtime role setup";
        await provisionRoles(roleClient, this.roleTarget, passwords);
        await enableProvisionedRoleLogins(roleClient, this.roleTarget);

        if (this.subjects.length) {
          stage = "synthetic local account setup";
          for (const subject of this.subjects)
            await roleClient.query(
              "insert into public.application_user (identity_subject, active) values ($1, true)",
              [subject],
            );
        }
      } finally {
        await roleClient.end();
      }

      const runtimeUrl = new URL(targetUrl);
      runtimeUrl.username = this.roleTarget.runtime;
      runtimeUrl.password = passwords.runtime;
      this.runtimeConnectionString = runtimeUrl.toString();
    } catch (error) {
      const failure = error as { code?: unknown; message?: unknown };
      const detail =
        typeof failure.message === "string"
          ? failure.message
              .replace(/postgres(?:ql)?:\/\/\S+/gi, "[connection redacted]")
              .replace(/(password|token|secret)[=: ]+\S+/gi, "$1=[redacted]")
              .slice(0, 120)
          : "unknown error";
      const sqlState =
        typeof failure.code === "string" && /^[0-9A-Z]{5}$/.test(failure.code)
          ? ` SQLSTATE ${failure.code}`
          : "";
      throw new Error(
        `Disposable local E2E ${stage} failed:${sqlState} ${detail}`,
      );
    }
  }

  async startWorker(): Promise<void> {
    if (!this.runtimeConnectionString)
      throw new Error("E2E database must be prepared before Worker startup");

    const config = JSON.parse(await readFile(appConfigPath, "utf8")) as {
      name: string;
      hyperdrive: Array<{
        binding: string;
        localConnectionString: string;
      }>;
    };
    const hyperdrive = config.hyperdrive.find(
      (binding) => binding.binding === "HYPERDRIVE",
    );
    if (!hyperdrive)
      throw new Error(
        "The local Worker configuration has no Hyperdrive binding",
      );
    config.name = `home-os-clerk-e2e-${this.runId}`;
    hyperdrive.localConnectionString = this.runtimeConnectionString;
    this.temporaryConfig = `apps/web/.wrangler-clerk-e2e-${this.runId}.jsonc`;
    await writeFile(this.temporaryConfig, JSON.stringify(config), {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await chmod(this.temporaryConfig, 0o600);

    const childEnv = { ...process.env };
    for (const key of [
      "HOME_OS_E2E_ADMIN_DATABASE_URL",
      "HOME_OS_ADMIN_DATABASE_URL",
      "HOME_OS_RUNTIME_DATABASE_URL",
      "CLERK_E2E_SUBJECT_A",
      "CLERK_E2E_SUBJECT_B",
      "CLERK_E2E_SUBJECT_C",
      "CLERK_E2E_EMAIL",
      "CLERK_E2E_PASSWORD",
      "CLERK_E2E_EMAIL_B",
      "CLERK_E2E_PASSWORD_B",
      "CLERK_E2E_EMAIL_C",
      "CLERK_E2E_PASSWORD_C",
      "CLERK_TESTING_TOKEN",
      "CLERK_FAPI",
    ])
      delete childEnv[key];

    const worker = spawn(
      "pnpm",
      [
        "exec",
        "wrangler",
        "dev",
        "--local",
        "--ip",
        "127.0.0.1",
        "--port",
        "8792",
        "--config",
        this.temporaryConfig,
      ],
      { env: childEnv, stdio: "inherit" },
    );

    let signal: NodeJS.Signals | undefined;
    const stopWorker = () => worker.kill(signal ?? "SIGTERM");
    const onInterrupt = () => {
      signal = "SIGINT";
      stopWorker();
    };
    const onTerminate = () => {
      signal = "SIGTERM";
      stopWorker();
    };
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
    const result = await new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve, reject) => {
      worker.once("error", reject);
      worker.once("exit", (code, childSignal) =>
        resolve({ code, signal: childSignal }),
      );
    });
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
    if (signal && !worker.killed) stopWorker();
    if (!signal && result.code !== 0)
      throw new Error("Local Clerk E2E Worker exited unexpectedly");
  }

  async close(): Promise<void> {
    if (this.temporaryConfig) {
      await unlink(this.temporaryConfig).catch(() => {});
      this.temporaryConfig = undefined;
    }
    if (!this.createdDatabase) return;

    const admin = new pg.Client({
      connectionString: this.administrativeUrl,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      application_name: "home-os-clerk-worker-e2e-cleanup",
    });
    await admin.connect();
    try {
      const owned = await admin.query<{
        owner_matches: boolean;
        marker: string | null;
      }>(
        `select d.datdba = (select oid from pg_roles where rolname = current_user) as owner_matches,
                shobj_description(d.oid, 'pg_database') as marker
           from pg_database d where d.datname = $1`,
        [this.databaseName],
      );
      if (
        owned.rows[0]?.owner_matches !== true ||
        owned.rows[0]?.marker !== this.marker
      )
        throw new Error("E2E teardown refused an unverified database target");
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
        [this.databaseName],
      );
      await admin.query(
        `drop database ${pg.escapeIdentifier(this.databaseName)}`,
      );
      this.createdDatabase = false;

      if (this.provisionedRoles) {
        await admin.query(
          `drop role ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
        );
        await admin.query(
          `drop role ${pg.escapeIdentifier(this.roleTarget.runtime)}`,
        );
        this.provisionedRoles = false;
      }
    } finally {
      await admin.end();
    }
  }
}

async function main(): Promise<void> {
  const runId = validateRunId(process.env.HOME_OS_CLERK_E2E_RUN_ID ?? "");
  const adminUrl = process.env.HOME_OS_E2E_ADMIN_DATABASE_URL;
  if (!adminUrl)
    throw new Error(
      "Set HOME_OS_E2E_ADMIN_DATABASE_URL to local home_os_f0_test",
    );
  const subjects = [
    process.env.CLERK_E2E_SUBJECT_A,
    process.env.CLERK_E2E_SUBJECT_B,
    process.env.CLERK_E2E_SUBJECT_C,
  ].filter((value): value is string => Boolean(value));
  const database = new HouseholdWorkerE2eDatabase(runId, adminUrl, subjects);
  try {
    await database.prepare();
    await database.startWorker();
  } finally {
    await database.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    process.stderr.write("Isolated Clerk Worker E2E setup failed closed.\n");
    process.exitCode = 1;
  });
}
