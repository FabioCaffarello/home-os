import type { HouseholdAdmissionCommandRepositories } from "@home-os/core/household";
import type { PostgresDatabase } from "@home-os/database";
import { PostgresUnitOfWork } from "../unit-of-work";
import {
  PostgresHouseholdAdmissionCommandRepository,
  PostgresHouseholdAdmissionMembershipRepository,
} from "./postgres-household-admission-commands";

/** Binds Admission and Household persistence capabilities to one PostgreSQL transaction. */
export function createHouseholdAdmissionCommandUnitOfWork(
  database: Pick<PostgresDatabase, "transaction">,
): PostgresUnitOfWork<HouseholdAdmissionCommandRepositories> {
  return new PostgresUnitOfWork(database, (transaction) => ({
    admissions: new PostgresHouseholdAdmissionCommandRepository(transaction),
    memberships: new PostgresHouseholdAdmissionMembershipRepository(
      transaction,
    ),
  }));
}
