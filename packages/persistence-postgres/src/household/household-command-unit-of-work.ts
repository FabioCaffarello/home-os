import type { HouseholdCommandRepositories } from "@home-os/core/household";
import type { PostgresDatabase } from "@home-os/database";
import { PostgresUnitOfWork } from "../unit-of-work";
import { PostgresHouseholdCommandRepository } from "./postgres-household-commands";

/** Binds all Household mutation facts and writes to one PostgreSQL transaction. */
export function createHouseholdCommandUnitOfWork(
  database: Pick<PostgresDatabase, "transaction">,
): PostgresUnitOfWork<HouseholdCommandRepositories> {
  return new PostgresUnitOfWork(database, (transaction) => ({
    commands: new PostgresHouseholdCommandRepository(transaction),
  }));
}
