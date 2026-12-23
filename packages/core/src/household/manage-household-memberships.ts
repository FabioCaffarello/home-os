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
    role: "administrator" | "member";
    expectedRoleVersion: number;
    expectedActorRoleVersion: number;
  }) {
    return this.memberships.changeRole({
      actorUserId: input.principal.userId,
      householdId: input.householdId,
      targetUserId: input.targetUserId,
      role: input.role,
      expectedRoleVersion: input.expectedRoleVersion,
      expectedActorRoleVersion: input.expectedActorRoleVersion,
    });
  }
}
