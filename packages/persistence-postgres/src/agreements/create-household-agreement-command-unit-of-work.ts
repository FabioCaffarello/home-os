import type { HouseholdAgreementCommandRepositories } from "@home-os/core/agreements";
import type { PostgresDatabase } from "@home-os/database";
import { PostgresUnitOfWork } from "../unit-of-work";
import { PostgresHouseholdAgreementCommandRepository } from "./postgres-household-agreements";

/** Binds Agreement facts and scoped persistence to one PostgreSQL transaction. */
export function createHouseholdAgreementCommandUnitOfWork(
  database: Pick<PostgresDatabase, "transaction">,
): PostgresUnitOfWork<HouseholdAgreementCommandRepositories> {
  return new PostgresUnitOfWork(database, (transaction) => ({
    agreements: new PostgresHouseholdAgreementCommandRepository(transaction),
  }));
}
