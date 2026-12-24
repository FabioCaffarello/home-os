import type { PostgresDatabase, PostgresTransaction } from "@home-os/database";
import type { TransactionDecision, UnitOfWork } from "@home-os/kernel";

class RollbackRequested<Value> extends Error {
  constructor(readonly value: Value) {
    super("Transaction rollback requested by application");
  }
}

class OperationFailed extends Error {
  constructor(readonly failure: unknown) {
    super("Transaction operation failed");
  }
}

/** Runs one operation with repositories created from its single Drizzle transaction. */
export class PostgresUnitOfWork<Repositories>
  implements UnitOfWork<Repositories>
{
  private active = false;

  constructor(
    private readonly database: Pick<PostgresDatabase, "transaction">,
    private readonly createRepositories: (
      transaction: PostgresTransaction,
    ) => Repositories,
  ) {}

  async run<Value>(
    operation: (
      repositories: Repositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value> {
    if (this.active)
      throw new Error(
        "Nested or concurrent unit-of-work execution is not supported",
      );

    this.active = true;
    let requestedRollback: RollbackRequested<Value> | undefined;
    let callbackFailure: unknown;
    let callbackFailed = false;
    try {
      return await this.database.transaction(async (transaction) => {
        const scopedTransaction = new Proxy(transaction, {
          get: (target, property, receiver) => {
            const value = Reflect.get(target, property, target);
            if (typeof value !== "function")
              return Reflect.get(target, property, receiver);

            return (...args: unknown[]) => {
              if (!this.active)
                throw new Error(
                  "Transaction-scoped repository is no longer active",
                );
              return Reflect.apply(value, target, args);
            };
          },
        });

        let decision: TransactionDecision<Value>;
        try {
          decision = await operation(
            this.createRepositories(scopedTransaction),
          );
        } catch (failure) {
          callbackFailure = failure;
          callbackFailed = true;
          throw new OperationFailed(failure);
        }
        if (decision.kind === "rollback") {
          requestedRollback = new RollbackRequested(decision.value);
          throw requestedRollback;
        }
        return decision.value;
      });
    } catch (error) {
      if (requestedRollback) {
        if (error === requestedRollback) return requestedRollback.value;
        throw new AggregateError(
          [requestedRollback, error],
          "Transaction rollback failed after an explicit rollback decision",
          { cause: requestedRollback },
        );
      }
      if (error instanceof OperationFailed) {
        throw error.failure;
      }
      // Drizzle normally rethrows the callback error after a successful rollback.
      // A different error here means rollback also failed; keep both failures.
      if (callbackFailed) {
        throw new AggregateError(
          [callbackFailure, error],
          "Transaction operation and rollback both failed",
          { cause: callbackFailure },
        );
      }
      throw error;
    } finally {
      this.active = false;
    }
  }
}
