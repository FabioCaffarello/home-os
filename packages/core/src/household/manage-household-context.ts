import type { AuthenticatedPrincipal } from "../identity/application-user.repository";
import type { HouseholdContextRepository } from "./household-context.repository";
import type { Uuid } from "@home-os/kernel";

/** Lists only memberships belonging to the authenticated local account. */
export class ListMyHouseholds {
  constructor(private readonly households: HouseholdContextRepository) {}

  execute(principal: AuthenticatedPrincipal) {
    return this.households.listMyHouseholds(principal.userId);
  }
}

/** Selects an explicitly targeted, currently authorized Household membership. */
export class SelectMyHousehold {
  constructor(private readonly households: HouseholdContextRepository) {}

  execute(principal: AuthenticatedPrincipal, householdId: Uuid) {
    return this.households.selectMyHousehold({
      applicationUserId: principal.userId,
      householdId,
    });
  }
}
