import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";
import { expect, it } from "vitest";

const adminUrl = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !adminUrl ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    adminUrl,
  )
)
  throw new Error("A dedicated local PostgreSQL 18 test database is required");

const run = promisify(execFile);

function provision(env: NodeJS.ProcessEnv, input: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve, reject) => {
      const child = spawn(
        "pnpm",
        ["exec", "tsx", "tooling/provision-household-member.ts"],
        { env },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(input);
    },
  );
}

it("provisions an active synthetic account through the local-only CLI", async () => {
  const database = `home_os_migration_${randomUUID().replaceAll("-", "")}`;
  const applicationUserId = randomUUID();
  const householdId = randomUUID();
  const identitySubject = `user_household_provision_${randomUUID()}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  let created = false;
  await admin.connect();
  try {
    await admin.query(`create database ${pg.escapeIdentifier(database)}`);
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${database}`;
    const env = {
      ...process.env,
      HOME_OS_ADMIN_DATABASE_URL: target.toString(),
      TARGET: "local",
    };
    await run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
      env,
      timeout: 30000,
    });

    const targetClient = new pg.Client({ connectionString: target.toString() });
    await targetClient.connect();
    try {
      await targetClient.query(
        "insert into public.application_user (id, identity_subject, active) values ($1, $2, true)",
        [applicationUserId, identitySubject],
      );
      await targetClient.query(
        "insert into public.household (id, name) values ($1, $2)",
        [householdId, "Synthetic household"],
      );
    } finally {
      await targetClient.end();
    }

    const input = `${JSON.stringify({
      identitySubject,
      householdId,
      role: "member",
    })}\n`;
    const first = await provision(env, input);
    expect(first.code).toBe(0);
    expect(first.stdout + first.stderr).toContain(
      "Household membership provisioned",
    );
    expect(first.stdout).not.toContain(identitySubject);
    expect(first.stdout).not.toContain(householdId);

    const replay = await provision(env, input);
    expect(replay.code).toBe(0);
    expect(replay.stdout + replay.stderr).toContain("already exists");
    expect(replay.stdout).not.toContain(identitySubject);
    expect(replay.stdout).not.toContain(householdId);

    const verify = new pg.Client({ connectionString: target.toString() });
    await verify.connect();
    try {
      const membership = await verify.query(
        `select role, is_selected from public.household_membership
         where household_id = $1::uuid and application_user_id = $2::uuid`,
        [householdId, applicationUserId],
      );
      expect(membership.rows).toEqual([{ role: "member", is_selected: false }]);
    } finally {
      await verify.end();
    }

    const unsafe = await provision(
      {
        ...env,
        HOME_OS_ADMIN_DATABASE_URL:
          "postgresql://home_os_local:home_os_local_only@127.0.0.1:55432/home_os_local",
      },
      input,
    );
    expect(unsafe.code).not.toBe(0);
    expect(unsafe.stdout + unsafe.stderr).not.toContain(identitySubject);
    expect(unsafe.stdout + unsafe.stderr).not.toContain(householdId);
  } finally {
    if (created) {
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()",
        [database],
      );
      await admin.query(`drop database ${pg.escapeIdentifier(database)}`);
    }
    await admin.end();
  }
}, 60000);
