import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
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

it("applies ordered migrations once, reports status, and rejects schema drift", async () => {
  const database = `home_os_migration_${randomUUID().replaceAll("-", "")}`;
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
    const simultaneous = await Promise.allSettled([
      run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
        env,
        timeout: 30000,
      }),
      run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
        env,
        timeout: 30000,
      }),
    ]);
    expect(simultaneous.some((result) => result.status === "fulfilled")).toBe(
      true,
    );
    const first = simultaneous.find((result) => result.status === "fulfilled");
    expect(first?.status === "fulfilled" ? first.value.stdout : "").toMatch(
      /"applied":(0|18)/,
    );
    const second = await run(
      "pnpm",
      ["exec", "tsx", "packages/database/src/migrate.ts"],
      { env, timeout: 30000 },
    );
    expect(second.stdout).toContain('"applied":0');
    const status = await run(
      "pnpm",
      ["exec", "tsx", "packages/database/src/migrate.ts"],
      {
        env: { ...env, OPERATION: "status" },
        timeout: 30000,
      },
    );
    expect(status.stdout).toContain('"state":"UP_TO_DATE"');
    const statusReport = JSON.parse(status.stdout) as Record<string, unknown>;
    expect(statusReport.migrationArtifactsSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(statusReport.sha256).toBeUndefined();

    const targetClient = new pg.Client({ connectionString: target.toString() });
    await targetClient.connect();
    try {
      const history = await targetClient.query(
        "select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id",
      );
      expect(history.rows).toHaveLength(18);
      await targetClient.query(
        "update drizzle.__drizzle_migrations set hash=$1",
        ["0".repeat(64)],
      );
      await expect(
        run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
          env: { ...env, OPERATION: "status" },
          timeout: 30000,
        }),
      ).rejects.toMatchObject({
        stdout: expect.stringContaining("CHECKSUM_MISMATCH"),
      });
      for (const row of history.rows) {
        await targetClient.query(
          "update drizzle.__drizzle_migrations set hash=$1 where created_at=$2",
          [row.hash, row.created_at],
        );
      }
      await targetClient.query(
        "update drizzle.__drizzle_migrations set id=99 where created_at=$1",
        [history.rows[0]?.created_at],
      );
      await expect(
        run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
          env: { ...env, OPERATION: "status" },
          timeout: 30000,
        }),
      ).rejects.toMatchObject({
        stdout: expect.stringContaining("INVALID_ORDER"),
      });
      await targetClient.query(
        "update drizzle.__drizzle_migrations set id=1 where created_at=$1",
        [history.rows[0]?.created_at],
      );
      await targetClient.query(
        "insert into drizzle.__drizzle_migrations (hash,created_at) values ($1,$2)",
        ["unknown", String(1797303485106)],
      );
      await expect(
        run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
          env: { ...env, OPERATION: "status" },
          timeout: 30000,
        }),
      ).rejects.toMatchObject({
        stdout: expect.stringContaining("UNKNOWN_MIGRATION"),
      });
      await targetClient.query(
        "delete from drizzle.__drizzle_migrations where created_at not in ($1,$2)",
        [history.rows[0]?.created_at, history.rows[1]?.created_at],
      );
      await targetClient.query(
        "alter table public.application_metadata alter column format_version type bigint",
      );
    } finally {
      await targetClient.end();
    }
    await expect(
      run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
        env: { ...env, OPERATION: "status" },
        timeout: 30000,
      }),
    ).rejects.toMatchObject({
      stdout: expect.stringContaining('"state":"DIVERGENT"'),
    });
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

it("rejects application objects that exist without migration history", async () => {
  const database = `home_os_migration_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  let created = false;
  await admin.connect();
  try {
    await admin.query(`create database ${pg.escapeIdentifier(database)}`);
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${database}`;
    const targetClient = new pg.Client({ connectionString: target.toString() });
    await targetClient.connect();
    try {
      await targetClient.query(
        "create table public.application_metadata (key text primary key not null, format_version integer not null)",
      );
    } finally {
      await targetClient.end();
    }
    await expect(
      run("pnpm", ["exec", "tsx", "packages/database/src/migrate.ts"], {
        env: {
          ...process.env,
          HOME_OS_ADMIN_DATABASE_URL: target.toString(),
          TARGET: "local",
          OPERATION: "status",
        },
        timeout: 30000,
      }),
    ).rejects.toMatchObject({
      stdout: expect.stringContaining("DIVERGENT"),
    });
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
}, 30000);

it("continues from the verified baseline migration without rewriting it", async () => {
  const database = `home_os_migration_${randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "home-os-baseline-prefix-"));
  const admin = new pg.Client({ connectionString: adminUrl });
  let created = false;
  await admin.connect();
  try {
    await admin.query(`create database ${pg.escapeIdentifier(database)}`);
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${database}`;
    await mkdir(join(folder, "meta"));
    await writeFile(
      join(folder, "0000_last_wonder_man.sql"),
      await readFile("packages/database/migrations/0000_last_wonder_man.sql"),
    );
    await writeFile(
      join(folder, "meta", "_journal.json"),
      JSON.stringify({
        version: "7",
        dialect: "postgresql",
        entries: [
          {
            idx: 0,
            version: "7",
            when: 1797303484106,
            tag: "0000_last_wonder_man",
            breakpoints: true,
          },
        ],
      }),
    );
    const targetClient = new pg.Client({ connectionString: target.toString() });
    await targetClient.connect();
    try {
      await migrate(drizzle(targetClient), {
        migrationsFolder: folder,
        migrationsSchema: "drizzle",
      });
    } finally {
      await targetClient.end();
    }

    const env = {
      ...process.env,
      HOME_OS_ADMIN_DATABASE_URL: target.toString(),
      TARGET: "local",
    };
    const applied = await run(
      "pnpm",
      ["exec", "tsx", "packages/database/src/migrate.ts"],
      { env, timeout: 30000 },
    );
    expect(applied.stdout).toContain('"applied":17');
    const status = await run(
      "pnpm",
      ["exec", "tsx", "packages/database/src/migrate.ts"],
      { env: { ...env, OPERATION: "status" }, timeout: 30000 },
    );
    expect(status.stdout).toContain('"state":"UP_TO_DATE"');
  } finally {
    if (created) {
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()",
        [database],
      );
      await admin.query(`drop database ${pg.escapeIdentifier(database)}`);
    }
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 30000);
