import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import "server-only";

import {
  RenameHousehold,
  type RenameHouseholdError,
  type RenameHouseholdResult,
} from "@home-os/core/household";
import type { openDatabase } from "@home-os/database";
import { InvalidUuidError, Uuid } from "@home-os/kernel";
import { createHouseholdCommandUnitOfWork } from "@home-os/persistence-postgres/household";

type Database = ReturnType<typeof openDatabase>["db"];
type RenameHouseholdExecutionResult =
  | { ok: true; value: RenameHouseholdResult }
  | {
      ok: false;
      error: RenameHouseholdError | "invalid-household-id";
    };

/** Composes the authorized Household profile mutation with its PostgreSQL port. */
export async function renameHouseholdForPrincipal(
  principal: AuthenticatedPrincipal,
  database: Database,
  input: { householdId: string; expectedName: string; name: string },
): Promise<RenameHouseholdExecutionResult> {
  try {
    return await new RenameHousehold(
      createHouseholdCommandUnitOfWork(database),
    ).execute({
      principal,
      householdId: new Uuid(input.householdId),
      expectedName: input.expectedName,
      name: input.name,
    });
  } catch (error) {
    if (error instanceof InvalidUuidError)
      return {
        ok: false as const,
        error: "invalid-household-id" as const,
      };
    throw error;
  }
}
