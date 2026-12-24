import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, UnitOfWork, Uuid } from "@home-os/kernel";
import { HouseholdId } from "../domain/household-id";
import { HouseholdMembershipId } from "../domain/household-membership-id";
import type { HouseholdCommandRepositories } from "./household-command.repository";
import type { HouseholdContextRepository } from "./household-context.repository";

export type HouseholdSelectionResult = { householdId: Uuid; changed: boolean };
export type HouseholdSelectionError =
  "account-inactive" | "not-member" | "conflict";

/** Lists only memberships belonging to the authenticated local account. */
export class ListMyHouseholds {
  constructor(private readonly households: HouseholdContextRepository) {}

  execute(principal: AuthenticatedPrincipal) {
    return this.households.listMyHouseholds(principal.userId);
  }
}

/** Selects an explicitly targeted, currently authorized Household membership. */
export class SelectMyHousehold {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCommandRepositories>,
  ) {}

  async execute(principal: AuthenticatedPrincipal, householdId: Uuid) {
    const targetId = new HouseholdId(householdId.toString());
    return this.unitOfWork.run<
      Result<HouseholdSelectionResult, HouseholdSelectionError>
    >(async ({ commands }) => {
      const state = await commands.lockSelectionState(principal.userId);
      if (!state.accountActive)
        return {
          kind: "rollback",
          value: { ok: false as const, error: "account-inactive" as const },
        };
      const selected = state.memberships.filter(
        (entry) => entry.membership.selected,
      );
      if (
        selected.length > 1 ||
        state.memberships.some(
          (entry) => entry.membership.selected && !entry.membership.active,
        )
      )
        return {
          kind: "rollback",
          value: { ok: false as const, error: "conflict" as const },
        };
      const target = state.memberships.find(
        (entry) =>
          entry.household.id.equals(targetId) && entry.membership.active,
      );
      if (!target)
        return {
          kind: "rollback",
          value: { ok: false as const, error: "not-member" as const },
        };
      const transition = target.membership.setSelected(true);
      if (!transition.ok)
        return {
          kind: "rollback",
          value: { ok: false as const, error: "not-member" as const },
        };
      const unchanged = target.membership.selected;
      if (unchanged)
        return {
          kind: "commit",
          value: {
            ok: true as const,
            value: { householdId: targetId, changed: false },
          },
        };
      if (
        !(await commands.persistSelection({
          applicationUserId: principal.userId,
          householdId: targetId,
          expectedSelectedMembershipId: selected[0]
            ? new HouseholdMembershipId(selected[0].membership.id.toString())
            : null,
        }))
      )
        return {
          kind: "rollback",
          value: { ok: false as const, error: "conflict" as const },
        };
      return {
        kind: "commit",
        value: {
          ok: true as const,
          value: { householdId: targetId, changed: true },
        },
      };
    });
  }
}
