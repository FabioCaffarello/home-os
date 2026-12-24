import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import "server-only";

import { CreateHousehold } from "@home-os/core/household";
import type { openDatabase } from "@home-os/database";
import { createHouseholdUnitOfWork } from "@home-os/persistence-postgres/household";

type Database = ReturnType<typeof openDatabase>["db"];

/** Composes Household application policy with its PostgreSQL port adapter. */
export function createHouseholdForPrincipal(
  principal: AuthenticatedPrincipal,
  database: Database,
  name: string,
  requestKey: string,
) {
  return new CreateHousehold(createHouseholdUnitOfWork(database), () =>
    crypto.randomUUID(),
  ).execute({ principal, name, requestKey });
}
