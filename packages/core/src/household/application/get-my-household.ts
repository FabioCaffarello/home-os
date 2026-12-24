import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { HouseholdRepository } from "./household.repository";

/** Returns a household through a membership resolved for the local principal. */
export class GetMyHousehold {
  constructor(private readonly households: HouseholdRepository) {}

  execute(principal: AuthenticatedPrincipal) {
    return this.households.resolveSelectionForMemberId(principal.userId);
  }
}
