import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";
import { expect, it } from "vitest";

const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
) {
  throw new Error(
    "HOME_OS_TEST_DATABASE_URL must identify the isolated local home_os_f0_test database",
  );
}
it("rejects a second cooperating migration process without exposing its connection string", async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock(104329771)");
    const run = promisify(execFile);
    await expect(
      run("pnpm", ["db:migrate"], {
        env: { ...process.env, HOME_OS_ADMIN_DATABASE_URL: url },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("Migration lock is held"),
    });
  } finally {
    await client.end();
  }
}, 30000);
