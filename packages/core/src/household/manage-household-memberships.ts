import type { Uuid } from "@home-os/kernel";
import type { AuthenticatedPrincipal } from "../identity/application-user.repository";
import type { HouseholdMembershipAdministrationRepository } from "./household-membership-administration.repository";

/** Changes one explicitly targeted membership role in the authenticated actor's Household. */
export class ChangeHouseholdMemberRole {
  constructor(
    private readonly memberships: HouseholdMembershipAdministrationRepository,
  ) {}

  execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    role: "administrator" | "member";
    expectedRoleVersion: number;
    expectedActorRoleVersion: number;
  }) {
    return this.memberships.changeRole({
      actorUserId: input.principal.userId,
      householdId: input.householdId,
      targetUserId: input.targetUserId,
      membershipId: input.membershipId,
      role: input.role,
      expectedRoleVersion: input.expectedRoleVersion,
      expectedActorRoleVersion: input.expectedActorRoleVersion,
    });
  }
}

/** Ends one active period without deleting its historic membership row. */
export class RemoveHouseholdMember {
  constructor(
    private readonly memberships: HouseholdMembershipAdministrationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    expectedTargetRoleVersion: number;
    expectedActorRoleVersion: number;
  }) {
    return this.memberships.removeMember({
      actorUserId: input.principal.userId,
      householdId: input.householdId,
      targetUserId: input.targetUserId,
      membershipId: input.membershipId,
      expectedTargetRoleVersion: input.expectedTargetRoleVersion,
      expectedActorRoleVersion: input.expectedActorRoleVersion,
      now: this.now(),
    });
  }
}

/** Ends only the authenticated user's explicitly selected membership period. */
export class LeaveHousehold {
  constructor(
    private readonly memberships: HouseholdMembershipAdministrationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    membershipId: Uuid;
    expectedRoleVersion: number;
  }) {
    return this.memberships.leaveHousehold({
      actorUserId: input.principal.userId,
      householdId: input.householdId,
      membershipId: input.membershipId,
      expectedRoleVersion: input.expectedRoleVersion,
      now: this.now(),
    });
  }
}
