/** The application explicitly decides whether a completed operation commits. */
export type TransactionDecision<Value> =
  | { readonly kind: "commit"; readonly value: Value }
  | { readonly kind: "rollback"; readonly value: Value };

/** One callback receives only repositories bound to the same transaction. */
export interface UnitOfWork<Repositories> {
  run<Value>(
    operation: (
      repositories: Repositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value>;
}
