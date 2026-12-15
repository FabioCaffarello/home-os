import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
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
it("rolls back a broken migration and can apply a corrected migration", async () => {
  const suffix = randomUUID().replaceAll("-", "");
  const schema = `f0_migrate_${suffix}`;
  const table = `f0_object_${suffix}`;
  const folder = await mkdtemp(join(tmpdir(), "home-os-migration-"));
  const client = new pg.Client({ connectionString: url });
  let connected = false;
  try {
    await mkdir(join(folder, "meta"));
    await writeFile(
      join(folder, "meta", "_journal.json"),
      JSON.stringify({
        version: "7",
        dialect: "postgresql",
        entries: [
          {
            idx: 0,
            version: "7",
            when: 1,
            tag: "0000_test",
            breakpoints: true,
          },
        ],
      }),
    );
    const file = join(folder, "0000_test.sql");
    await writeFile(
      file,
      `CREATE TABLE "${table}" (id integer);\n--> statement-breakpoint\nINVALID SQL;`,
    );
    await client.connect();
    connected = true;
    const db = drizzle(client);
    const config = { migrationsFolder: folder, migrationsSchema: schema };
    await expect(migrate(db, config)).rejects.toThrow();
    const absent = await client.query("select to_regclass($1) as name", [
      table,
    ]);
    expect(absent.rows[0]?.name).toBeNull();
    await writeFile(file, `CREATE TABLE "${table}" (id integer);`);
    await migrate(db, config);
    await migrate(db, config);
    const present = await client.query("select to_regclass($1) as name", [
      table,
    ]);
    expect(present.rows[0]?.name).toBe(table);
  } finally {
    if (connected) {
      await client.query(`DROP TABLE IF EXISTS "${table}"`);
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
    await client.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 30000);
