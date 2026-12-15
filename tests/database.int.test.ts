import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { openDatabase } from "../packages/database/src/index";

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
describe("PostgreSQL transactions", () => {
  it("commits, rolls back and isolates concurrent transactions", async () => {
    const db = openDatabase(url);
    const table = sql.identifier(`f0_test_${randomUUID().replaceAll("-", "")}`);
    let created = false;
    try {
      const version = await db.db.execute(
        sql`select current_setting('server_version_num')::integer as version`,
      );
      expect(Number(version.rows[0]?.version)).toBeGreaterThanOrEqual(180000);
      expect(Number(version.rows[0]?.version)).toBeLessThan(190000);
      await db.db.execute(sql`create table ${table} (id integer primary key)`);
      created = true;
      await db.transaction(async (tx) => {
        await tx.execute(sql`insert into ${table} values (1)`);
      });
      await expect(
        db.transaction(async (tx) => {
          await tx.execute(sql`insert into ${table} values (2)`);
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
      const other = openDatabase(url);
      try {
        await Promise.all([
          db.transaction(async (tx) => {
            await tx.execute(sql`insert into ${table} values (3)`);
          }),
          other.transaction(async (tx) => {
            await tx.execute(sql`insert into ${table} values (4)`);
          }),
        ]);
      } finally {
        await other.close();
      }
      const result = await db.db.execute(
        sql`select id from ${table} order by id`,
      );
      expect(result.rows.map((row) => row.id)).toEqual([1, 3, 4]);
    } finally {
      if (created) await db.db.execute(sql`drop table ${table}`);
      await db.close();
    }
  });
});
