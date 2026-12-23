import "server-only";

import { ChangeHouseholdMemberRole } from "@home-os/core";
import { InvalidUuidError, Uuid } from "@home-os/kernel";
import { withHouseholdOperationPrincipal } from "./access";
import { PostgresHouseholdMembershipAdministrationRepository } from "./postgres-household-memberships";

export async function changeHouseholdMemberRole(input: {
  householdId: string;
  targetUserId: string;
  role: "administrator" | "member";
  expectedRoleVersion: number;
  expectedActorRoleVersion: number;
}) {
  let householdId: Uuid;
  let targetUserId: Uuid;
  try {
    householdId = new Uuid(input.householdId);
    targetUserId = new Uuid(input.targetUserId);
  } catch (error) {
    if (error instanceof InvalidUuidError)
      return {
        status: "authorized" as const,
        value: { ok: false as const, error: "not-authorized" as const },
      };
    throw error;
  }

  return withHouseholdOperationPrincipal((principal, database) =>
    new ChangeHouseholdMemberRole(
      new PostgresHouseholdMembershipAdministrationRepository(database),
    ).execute({
      principal,
      householdId,
      targetUserId,
      role: input.role,
      expectedRoleVersion: input.expectedRoleVersion,
      expectedActorRoleVersion: input.expectedActorRoleVersion,
    }),
  );
}
