import "server-only";

import { ListMyHouseholds, SelectMyHousehold } from "@home-os/core/household";
import { InvalidUuidError, Uuid } from "@home-os/kernel";
import {
  createHouseholdCommandUnitOfWork,
  PostgresHouseholdRepository,
} from "@home-os/persistence-postgres/household";
import { withHouseholdOperationPrincipal } from "./access";

export async function loadMyHouseholds() {
  return withHouseholdOperationPrincipal((principal, database) =>
    new ListMyHouseholds(new PostgresHouseholdRepository(database)).execute(
      principal,
    ),
  );
}

export async function selectMyHousehold(householdId: string) {
  let target: Uuid;
  try {
    target = new Uuid(householdId);
  } catch (error) {
    if (error instanceof InvalidUuidError)
      return {
        status: "authorized" as const,
        value: { ok: false as const, error: "not-member" as const },
      };
    throw error;
  }
  return withHouseholdOperationPrincipal((principal, database) =>
    new SelectMyHousehold(createHouseholdCommandUnitOfWork(database)).execute(
      principal,
      target,
    ),
  );
}
