import type { HouseholdCreationRepositories } from "@home-os/core/household";
import type { PostgresDatabase } from "@home-os/database";
import { PostgresUnitOfWork } from "../unit-of-work";
import { PostgresHouseholdCreationRepository } from "./postgres-household-creation";

/** Composes the transaction-scoped Household creation port. */
export function createHouseholdUnitOfWork(
  database: Pick<PostgresDatabase, "transaction">,
): PostgresUnitOfWork<HouseholdCreationRepositories> {
  return new PostgresUnitOfWork(database, (transaction) => ({
    households: new PostgresHouseholdCreationRepository(transaction),
  }));
}
