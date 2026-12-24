import "server-only";

import {
  ChangeHouseholdMemberRole,
  LeaveHousehold,
  RemoveHouseholdMember,
} from "@home-os/core/household";
import { InvalidUuidError, Uuid } from "@home-os/kernel";
import { PostgresHouseholdMembershipAdministrationRepository } from "@home-os/persistence-postgres/household";
import { withHouseholdOperationPrincipal } from "./access";

export async function changeHouseholdMemberRole(input: {
  householdId: string;
  membershipId: string;
  targetUserId: string;
  role: "administrator" | "member";
  expectedRoleVersion: number;
  expectedActorRoleVersion: number;
}) {
  let householdId: Uuid;
  let targetUserId: Uuid;
  let membershipId: Uuid;
  try {
    householdId = new Uuid(input.householdId);
    targetUserId = new Uuid(input.targetUserId);
    membershipId = new Uuid(input.membershipId);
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
      membershipId,
      role: input.role,
      expectedRoleVersion: input.expectedRoleVersion,
      expectedActorRoleVersion: input.expectedActorRoleVersion,
    }),
  );
}

export async function removeHouseholdMember(input: {
  householdId: string;
  targetUserId: string;
  membershipId: string;
  expectedTargetRoleVersion: number;
  expectedActorRoleVersion: number;
}) {
  let householdId: Uuid;
  let targetUserId: Uuid;
  let membershipId: Uuid;
  try {
    householdId = new Uuid(input.householdId);
    targetUserId = new Uuid(input.targetUserId);
    membershipId = new Uuid(input.membershipId);
  } catch (error) {
    if (error instanceof InvalidUuidError)
      return {
        status: "authorized" as const,
        value: { ok: false as const, error: "not-authorized" as const },
      };
    throw error;
  }

  return withHouseholdOperationPrincipal((principal, database) =>
    new RemoveHouseholdMember(
      new PostgresHouseholdMembershipAdministrationRepository(database),
    ).execute({
      principal,
      householdId,
      targetUserId,
      membershipId,
      expectedTargetRoleVersion: input.expectedTargetRoleVersion,
      expectedActorRoleVersion: input.expectedActorRoleVersion,
    }),
  );
}

export async function leaveHousehold(input: {
  householdId: string;
  membershipId: string;
  expectedRoleVersion: number;
}) {
  let householdId: Uuid;
  let membershipId: Uuid;
  try {
    householdId = new Uuid(input.householdId);
    membershipId = new Uuid(input.membershipId);
  } catch (error) {
    if (error instanceof InvalidUuidError)
      return {
        status: "authorized" as const,
        value: { ok: false as const, error: "target-not-member" as const },
      };
    throw error;
  }

  return withHouseholdOperationPrincipal((principal, database) =>
    new LeaveHousehold(
      new PostgresHouseholdMembershipAdministrationRepository(database),
    ).execute({
      principal,
      householdId,
      membershipId,
      expectedRoleVersion: input.expectedRoleVersion,
    }),
  );
}
