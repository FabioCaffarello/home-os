import type { PostgresDatabase, PostgresTransaction } from "@home-os/database";
import { describe, expect, it, vi } from "vitest";
import { PostgresUnitOfWork } from "../src/unit-of-work";

function fakeDatabase() {
  const execute = vi.fn(async () => ({ rows: [] }));
  const transaction = {
    execute,
  } as unknown as PostgresTransaction;
  const outcomes: string[] = [];
  const database = {
    async transaction<Value>(
      operation: (tx: PostgresTransaction) => Promise<Value>,
    ) {
      try {
        const value = await operation(transaction);
        outcomes.push("commit");
        return value;
      } catch (error) {
        outcomes.push("rollback");
        throw error;
      }
    },
  } as Pick<PostgresDatabase, "transaction">;
  return { database, execute, outcomes };
}

describe("PostgresUnitOfWork", () => {
  it("commits one callback decision and returns its value", async () => {
    const fake = fakeDatabase();
    const unitOfWork = new PostgresUnitOfWork(fake.database, (tx) => ({
      first: { execute: tx.execute.bind(tx) },
      second: { execute: tx.execute.bind(tx) },
    }));

    await expect(
      unitOfWork.run(async ({ first, second }) => {
        await first.execute("select 1");
        await second.execute("select 2");
        return { kind: "commit", value: "saved" };
      }),
    ).resolves.toBe("saved");
    expect(fake.outcomes).toEqual(["commit"]);
    expect(fake.execute).toHaveBeenCalledTimes(2);
  });

  it("rolls back an explicit application decision and returns its value", async () => {
    const fake = fakeDatabase();
    const unitOfWork = new PostgresUnitOfWork(fake.database, (tx) => ({
      execute: tx.execute.bind(tx),
    }));

    await expect(
      unitOfWork.run(async ({ execute }) => {
        await execute("update local_state");
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      }),
    ).resolves.toEqual({ ok: false, error: "conflict" });
    expect(fake.outcomes).toEqual(["rollback"]);
  });

  it("rolls back thrown failures and rejects nested execution", async () => {
    const fake = fakeDatabase();
    const unitOfWork = new PostgresUnitOfWork(fake.database, () => ({}));
    const failure = new Error("repository failed");

    await expect(
      unitOfWork.run(async () => {
        await unitOfWork.run(async () => ({
          kind: "commit",
          value: undefined,
        }));
        throw failure;
      }),
    ).rejects.toThrow(
      "Nested or concurrent unit-of-work execution is not supported",
    );
    expect(fake.outcomes).toEqual(["rollback"]);
  });

  it("invalidates transaction-scoped repositories after completion", async () => {
    const fake = fakeDatabase();
    const unitOfWork = new PostgresUnitOfWork(fake.database, (tx) => ({
      execute: tx.execute.bind(tx),
    }));
    let escaped: { execute(query: string): Promise<unknown> } | undefined;

    await unitOfWork.run(async (repositories) => {
      escaped = repositories;
      return { kind: "commit", value: undefined };
    });

    expect(() => escaped?.execute("select 1")).toThrow(
      "Transaction-scoped repository is no longer active",
    );
  });

  it("preserves both the operation and rollback failures", async () => {
    const operationFailure = new Error("write failed");
    const rollbackFailure = new Error("rollback failed");
    const database = {
      async transaction<Value>(
        operation: (tx: PostgresTransaction) => Promise<Value>,
      ) {
        try {
          return await operation({
            execute: vi.fn(),
          } as unknown as PostgresTransaction);
        } catch {
          throw rollbackFailure;
        }
      },
    } as Pick<PostgresDatabase, "transaction">;
    const unitOfWork = new PostgresUnitOfWork(database, () => ({}));

    await expect(
      unitOfWork.run(async () => {
        throw operationFailure;
      }),
    ).rejects.toMatchObject({
      message: "Transaction operation and rollback both failed",
      errors: [operationFailure, rollbackFailure],
    });
  });
});
