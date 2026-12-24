import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Uuid } from "@home-os/kernel";
import { HouseholdId } from "../domain/household-id";
import type { HouseholdContextRepository } from "./household-context.repository";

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

  async execute(principal: AuthenticatedPrincipal, householdId: Uuid) {
    const targetId = new HouseholdId(householdId.toString());
    const resolution = await this.households.listMyHouseholds(principal.userId);
    if (resolution.status === "account-inactive")
      return { ok: false as const, error: "account-inactive" as const };
    if (resolution.status === "selection-unavailable")
      return { ok: false as const, error: "conflict" as const };
    if (resolution.status === "onboarding")
      return { ok: false as const, error: "not-member" as const };
    if (
      resolution.households.some(
        (entry) =>
          !entry.membership.active ||
          entry.membership.selected !== entry.selected,
      ) ||
      resolution.households.filter((entry) => entry.selected).length > 1
    )
      return { ok: false as const, error: "conflict" as const };

    const target = resolution.households.find((entry) =>
      entry.household.id.equals(targetId),
    );
    if (!target) return { ok: false as const, error: "not-member" as const };
    if (!target.membership.setSelected(true).ok)
      return { ok: false as const, error: "not-member" as const };

    return this.households.selectMyHousehold({
      applicationUserId: principal.userId,
      householdId: targetId,
    });
  }
}
