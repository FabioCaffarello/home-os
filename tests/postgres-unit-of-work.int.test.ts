import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { expect, it } from "vitest";
import { openDatabase } from "../packages/database/src/index";
import { PostgresUnitOfWork } from "../packages/persistence-postgres/src/unit-of-work";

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

it("shares one transaction across repositories and rolls back all writes", async () => {
  const schema = `f07_uow_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: url });
  const database = openDatabase(url);
  let connected = false;
  try {
    await admin.connect();
    connected = true;
    await admin.query(`create schema "${schema}"`);
    await admin.query(
      `create table "${schema}".first_write (value text primary key)`,
    );
    await admin.query(
      `create table "${schema}".second_write (value text primary key)`,
    );
    await admin.query(
      `create table "${schema}".versioned (id integer primary key, revision integer not null)`,
    );
    await admin.query(`insert into "${schema}".versioned values (1, 0)`);

    const first = sql`${sql.identifier(schema)}.${sql.identifier("first_write")}`;
    const second = sql`${sql.identifier(schema)}.${sql.identifier("second_write")}`;
    const versioned = sql`${sql.identifier(schema)}.${sql.identifier("versioned")}`;
    const create = () =>
      new PostgresUnitOfWork(database, (transaction) => ({
        first: {
          write: (value: string) =>
            transaction.execute(
              sql`insert into ${first} (value) values (${value})`,
            ),
        },
        second: {
          write: (value: string) =>
            transaction.execute(
              sql`insert into ${second} (value) values (${value})`,
            ),
        },
        compareAndSwap: (expected: number) =>
          transaction.execute<{ revision: number }>(sql`
            update ${versioned} set revision = revision + 1
            where id = 1 and revision = ${expected}
            returning revision
          `),
      }));

    await create().run(async ({ first, second }) => {
      await first.write("committed-first");
      await second.write("committed-second");
      return { kind: "commit", value: undefined };
    });
    const committed = await admin.query(
      `select (select count(*) from "${schema}".first_write)::int as first, (select count(*) from "${schema}".second_write)::int as second`,
    );
    expect(committed.rows[0]).toEqual({ first: 1, second: 1 });

    const negativeResult = await create().run(async ({ first }) => {
      await first.write("business-rejection-attempt");
      return {
        kind: "commit",
        value: { ok: false, error: "recorded-attempt" },
      } as const;
    });
    expect(negativeResult).toEqual({
      ok: false,
      error: "recorded-attempt",
    });

    const failure = new Error("abort after first repository write");
    await expect(
      create().run(async ({ first, second }) => {
        await first.write("rolled-back-first");
        await second.write("rolled-back-second");
        return { kind: "rollback", value: failure.message };
      }),
    ).resolves.toBe(failure.message);
    await expect(
      create().run(async ({ first }) => {
        await first.write("exception-first");
        throw failure;
      }),
    ).rejects.toBe(failure);
    const rolledBack = await admin.query(
      `select (select count(*) from "${schema}".first_write)::int as first, (select count(*) from "${schema}".second_write)::int as second`,
    );
    expect(rolledBack.rows[0]).toEqual({ first: 2, second: 1 });

    const leftDatabase = openDatabase(url);
    const rightDatabase = openDatabase(url);
    try {
      const left = new PostgresUnitOfWork(leftDatabase, (transaction) => ({
        compareAndSwap: (expected: number) =>
          transaction.execute<{ revision: number }>(sql`
            update ${versioned} set revision = revision + 1
            where id = 1 and revision = ${expected}
            returning revision
          `),
      }));
      const right = new PostgresUnitOfWork(rightDatabase, (transaction) => ({
        compareAndSwap: (expected: number) =>
          transaction.execute<{ revision: number }>(sql`
            update ${versioned} set revision = revision + 1
            where id = 1 and revision = ${expected}
            returning revision
          `),
      }));
      const outcomes = await Promise.all([
        left.run(async ({ compareAndSwap }) => {
          const result = await compareAndSwap(0);
          return {
            kind: "commit",
            value: result.rows.length === 1,
          } as const;
        }),
        right.run(async ({ compareAndSwap }) => {
          const result = await compareAndSwap(0);
          return {
            kind: "commit",
            value: result.rows.length === 1,
          } as const;
        }),
      ]);
      expect(outcomes.filter(Boolean)).toHaveLength(1);
      const finalRevision = await admin.query(
        `select revision from "${schema}".versioned where id = 1`,
      );
      expect(finalRevision.rows[0].revision).toBe(1);
    } finally {
      await Promise.all([leftDatabase.close(), rightDatabase.close()]);
    }
  } finally {
    try {
      await database.close();
    } finally {
      if (connected)
        try {
          await admin.query(`drop schema if exists "${schema}" cascade`);
        } finally {
          await admin.end();
        }
    }
  }
}, 30000);
