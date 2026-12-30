import type { ExpenseCommandRepositories } from "@home-os/core/financial-management";
import type { PostgresDatabase } from "@home-os/database";
import { PostgresUnitOfWork } from "../unit-of-work";
import { PostgresHouseholdAgreementRepository } from "../agreements/postgres-household-agreements";
import { PostgresExpenseRepository } from "./postgres-expenses";

/** Reuses one transaction for locked Household facts, Agreement terms and expense persistence. */
export function createExpenseCommandUnitOfWork(
  database: Pick<PostgresDatabase, "transaction">,
): PostgresUnitOfWork<ExpenseCommandRepositories> {
  return new PostgresUnitOfWork(database, (transaction) => {
    const expenses = new PostgresExpenseRepository(transaction);
    return {
      expenses,
      agreements: new PostgresHouseholdAgreementRepository(transaction),
    };
  });
}
