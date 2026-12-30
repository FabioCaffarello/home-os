import { execFile, spawn } from "node:child_process";
import { chmod, readFile, unlink, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createClerkClient } from "@clerk/backend";
import pg from "pg";
import { isAllowedLocalMigrationTarget } from "../../packages/database/src/local-target";
import {
  enableProvisionedRoleLogins,
  provisionRoles,
  type RoleProvisioningTarget,
  reconcileRolePrivileges,
  temporaryRolePasswords,
} from "../neon/roles.mjs";
import { environmentFileValue, loadLocalClerkEnvironment } from "./local-env";

const execFileAsync = promisify(execFile);
const appConfigPath = "apps/web/wrangler.local.jsonc";

async function verifyWorkerClerkKeys(
  publishableKey: string,
  secretKey: string,
): Promise<void> {
  try {
    const buildKey =
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ??
      environmentFileValue(
        "apps/web/.env.local",
        "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
      );
    const workerKey = environmentFileValue(
      "apps/web/.dev.vars",
      "CLERK_SECRET_KEY",
    );
    if (buildKey !== publishableKey || workerKey !== secretKey)
      throw new Error("Key mismatch");
  } catch {
    throw new Error("Runner keys do not match the protected local Worker keys");
  }
}

async function buildWorkerWithoutRunnerCredentials(): Promise<void> {
  const buildEnvironment = { ...process.env };
  for (const key of [
    "CLERK_PUBLISHABLE_KEY",
    "CLERK_SECRET_KEY",
    "CLERK_TESTING_TOKEN",
    "CLERK_FAPI",
    "CLERK_E2E_INSTANCE_ID",
    "CLERK_E2E_EMAIL",
    "CLERK_E2E_PASSWORD",
    "CLERK_E2E_SUBJECT_A",
    "CLERK_E2E_EMAIL_B",
    "CLERK_E2E_PASSWORD_B",
    "CLERK_E2E_SUBJECT_B",
    "CLERK_E2E_EMAIL_C",
    "CLERK_E2E_PASSWORD_C",
    "CLERK_E2E_SUBJECT_C",
    "HOME_OS_E2E_ADMIN_DATABASE_URL",
    "HOME_OS_ADMIN_DATABASE_URL",
    "HOME_OS_RUNTIME_DATABASE_URL",
    "HOME_OS_CLERK_E2E_RUN_ID",
  ])
    delete buildEnvironment[key];

  await execFileAsync(
    "pnpm",
    ["--filter", "@home-os/web", "cloudflare:build"],
    { env: buildEnvironment, maxBuffer: 16 * 1024 * 1024 },
  );
}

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

      const existingRoles = await admin.query(
        "select rolname from pg_roles where rolname = any($1::text[])",
        [[this.roleTarget.migrator, this.roleTarget.runtime]],
      );
      if (existingRoles.rows.length > 0)
        throw new Error("Refusing to reuse pre-existing E2E roles");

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
            "household_invitation",
            "household_claim_attempt",
            "household_agreement",
            "household_agreement_version",
            "household_agreement_participant",
            "household_expense",
            "household_expense_allocation",
          ]) {
            await roleClient.query(
              `ALTER TABLE public.${pg.escapeIdentifier(table)} OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
            );
          }
          await roleClient.query(
            `ALTER FUNCTION public.lock_active_application_user(uuid) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query(
            `ALTER FUNCTION public.rename_selected_household(uuid, uuid, text, text) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query(
            `ALTER FUNCTION public.select_my_household(uuid, uuid) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query(
            `ALTER FUNCTION public.change_household_member_role(uuid, uuid, uuid, uuid, text, integer, integer) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query(
            `ALTER FUNCTION public.remove_household_member(uuid, uuid, uuid, uuid, integer, integer, timestamptz) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          await roleClient.query(
            `ALTER FUNCTION public.leave_household_membership(uuid, uuid, uuid, integer, timestamptz) OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
          );
          for (const signature of [
            "lock_household_command_state(uuid, uuid, uuid, text)",
            "lock_household_command_state(uuid, uuid, uuid, uuid, text)",
            "persist_household_name_from_core(uuid, uuid, text, text)",
            "persist_household_selection_from_core(uuid, uuid, uuid)",
            "persist_household_membership_role_from_core(uuid, uuid, uuid, uuid, integer, integer, text)",
            "persist_household_membership_end_from_core(uuid, uuid, uuid, uuid, integer, integer, text, timestamptz)",
            "lock_household_admission_decision_from_core(uuid, uuid)",
            "persist_household_admission_decision_from_core(uuid, uuid, text, text, timestamptz, uuid, uuid)",
            "lock_household_invitation_issue_facts_from_core(uuid, uuid, uuid)",
            "persist_household_invitation_issue_from_core(uuid, uuid, uuid, uuid, text, timestamptz, timestamptz)",
            "lock_household_invitation_claim_facts_from_core(uuid, text, timestamptz)",
            "record_household_invitation_claim_failure_from_core(uuid, timestamptz)",
            "persist_household_invitation_transition_from_core(uuid, uuid, text, text, uuid, timestamptz, uuid)",
            "issue_household_invitation(uuid, uuid, uuid, uuid, text, timestamptz)",
            "list_household_invitations(uuid, timestamptz)",
            "revoke_household_invitation(uuid, uuid, timestamptz)",
            "claim_household_invitation(uuid, text, timestamptz)",
            "get_my_admission_requests(uuid, timestamptz)",
            "withdraw_admission_request(uuid, uuid, timestamptz)",
            "decide_household_admission(uuid, uuid, text, timestamptz)",
            "propose_household_agreement(uuid, uuid, uuid, uuid, uuid, jsonb, timestamptz)",
            "decide_household_agreement(uuid, uuid, text, timestamptz)",
            "withdraw_household_agreement_proposal(uuid, uuid, timestamptz)",
            "lock_household_agreement_proposal_facts_from_core(uuid, uuid, uuid[])",
            "persist_household_agreement_proposal_from_core(uuid, uuid, uuid, uuid, uuid, integer, timestamptz, jsonb)",
            "lock_household_agreement_decision_facts_from_core(uuid, uuid)",
            "persist_household_agreement_decision_from_core(uuid, uuid, text, uuid, text, timestamptz, text, timestamptz, timestamptz, uuid, timestamptz)",
            "persist_household_agreement_withdrawal_from_core(uuid, uuid, uuid, text, timestamptz)",
            "list_my_household_agreements(uuid)",
            "lock_household_expense_registration_from_core(uuid, uuid, uuid, uuid[])",
            "persist_household_expense_from_core(uuid, uuid, jsonb)",
            "list_my_household_expenses(uuid, date, date)",
            "get_my_household_expense(uuid, uuid)",
          ]) {
            await roleClient.query(
              `ALTER FUNCTION public.${signature} OWNER TO ${pg.escapeIdentifier(this.roleTarget.migrator)}`,
            );
          }
          await roleClient.query("COMMIT");
        } catch (error) {
          await roleClient.query("ROLLBACK").catch(() => {});
          throw error;
        }

        stage = "least-privilege runtime role setup";
        await provisionRoles(roleClient, this.roleTarget, passwords);
        await enableProvisionedRoleLogins(roleClient, this.roleTarget);
        const migratorUrl = new URL(targetUrl);
        migratorUrl.username = this.roleTarget.migrator;
        migratorUrl.password = passwords.migrator;
        const migratorClient = new pg.Client({
          connectionString: migratorUrl.toString(),
          connectionTimeoutMillis: 5000,
          statement_timeout: 10000,
          application_name: "home-os-clerk-worker-e2e-function-grants",
        });
        await migratorClient.connect();
        try {
          await reconcileRolePrivileges(
            roleClient,
            migratorClient,
            this.roleTarget,
            { migrator: true, runtime: true },
          );
        } finally {
          await migratorClient.end();
        }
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
      "CLERK_E2E_INSTANCE_ID",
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
      "node_modules/.bin/wrangler",
      [
        "dev",
        "--local",
        "--ip",
        "127.0.0.1",
        "--port",
        "8792",
        "--config",
        this.temporaryConfig,
      ],
      { env: childEnv, stdio: ["ignore", "pipe", "pipe"] },
    );

    let unhandledRuntimeFailure = false;
    let outputTail = "";
    const inspectWorkerOutput = (chunk: Buffer) => {
      const output = outputTail + chunk.toString("utf8");
      if (/unhandled[\s_-]*rejection|uncaught[\s_-]*exception/i.test(output))
        unhandledRuntimeFailure = true;
      outputTail = output.slice(-64);
    };
    worker.stdout?.on("data", inspectWorkerOutput);
    worker.stderr?.on("data", inspectWorkerOutput);

    let signal: NodeJS.Signals | undefined;
    const stopWorker = () =>
      worker.kill(signal === "SIGTERM" ? "SIGINT" : (signal ?? "SIGTERM"));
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
    if (unhandledRuntimeFailure)
      throw new Error(
        "Local Clerk E2E Worker emitted an unhandled process exception",
      );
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
  loadLocalClerkEnvironment();
  const runId = validateRunId(process.env.HOME_OS_CLERK_E2E_RUN_ID ?? "");
  const publishableKey = process.env.CLERK_PUBLISHABLE_KEY ?? "";
  const secretKey = process.env.CLERK_SECRET_KEY ?? "";
  const expectedInstanceId = process.env.CLERK_E2E_INSTANCE_ID ?? "";
  const frontendApi = publishableKey.startsWith("pk_test_")
    ? Buffer.from(publishableKey.slice("pk_test_".length), "base64")
        .toString("utf8")
        .replace(/\$$/, "")
    : "";
  if (
    !/^[-a-z0-9]+\.clerk\.accounts\.dev$/i.test(frontendApi) ||
    !secretKey.startsWith("sk_test_") ||
    !/^ins_[A-Za-z0-9]+$/.test(expectedInstanceId)
  )
    throw new Error("Approved Clerk development instance is required");

  await verifyWorkerClerkKeys(publishableKey, secretKey);

  try {
    const instance = await createClerkClient({ secretKey }).instance.get();
    if (
      instance.environmentType !== "development" ||
      instance.id !== expectedInstanceId
    )
      throw new Error("Instance mismatch");
  } catch {
    throw new Error("Clerk development instance verification failed");
  }

  await buildWorkerWithoutRunnerCredentials();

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
  let requestedSignal: NodeJS.Signals | undefined;
  const onInterrupt = () => {
    requestedSignal = "SIGINT";
  };
  const onTerminate = () => {
    requestedSignal = "SIGTERM";
  };
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);
  try {
    await database.prepare();
    if (requestedSignal)
      throw new Error("Isolated Clerk Worker E2E was interrupted");
    await database.startWorker();
    if (requestedSignal)
      throw new Error("Isolated Clerk Worker E2E was interrupted");
  } finally {
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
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
