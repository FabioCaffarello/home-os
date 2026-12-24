import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, Uuid } from "@home-os/kernel";
import { HouseholdId } from "../domain/household-id";
import { HouseholdName } from "../domain/household-name";
import type { HouseholdRepository } from "./household.repository";
import type { HouseholdContextRepository } from "./household-context.repository";

export type HouseholdRenameRepository = Pick<
  HouseholdRepository,
  "resolveSelectionForMemberId" | "renameSelectedForAdministrator"
> &
  Pick<HouseholdContextRepository, "listMyHouseholds">;

export type RenameHouseholdError =
  | "empty"
  | "too-long"
  | "invalid-current-name"
  | "account-inactive"
  | "not-authorized"
  | "not-selected"
  | "conflict";

export type RenameHouseholdResult = {
  householdId: Uuid;
  name: HouseholdName;
  changed: boolean;
};

/** Renames one explicitly targeted, selected Household for an administrator. */
export class RenameHousehold {
  constructor(private readonly households: HouseholdRenameRepository) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    expectedName: string;
    name: string;
  }): Promise<Result<RenameHouseholdResult, RenameHouseholdError>> {
    const expectedName = HouseholdName.parse(input.expectedName);
    if (!expectedName.ok || expectedName.value.value !== input.expectedName)
      return { ok: false, error: "invalid-current-name" };

    const name = HouseholdName.parse(input.name);
    if (!name.ok) return name;
    const targetHouseholdId = new HouseholdId(input.householdId.toString());
    const selected = await this.households.resolveSelectionForMemberId(
      input.principal.userId,
    );
    if (
      selected.status !== "selected" ||
      !selected.access.household.id.equals(targetHouseholdId) ||
      !selected.access.membership.selected
    ) {
      const memberships = await this.households.listMyHouseholds(
        input.principal.userId,
      );
      if (memberships.status === "account-inactive")
        return { ok: false, error: "account-inactive" };
      if (memberships.status === "selection-unavailable")
        return { ok: false, error: "conflict" };
      if (
        memberships.status === "available" &&
        memberships.households.some((entry) =>
          entry.household.id.equals(targetHouseholdId),
        )
      )
        return { ok: false, error: "not-selected" };
      return { ok: false, error: "not-authorized" };
    }
    if (
      !selected.access.membership.active ||
      !selected.access.membership.canAdministerHousehold(targetHouseholdId)
    )
      return { ok: false, error: "not-authorized" };
    const household = selected.access.household.rename(name.value);
    if (
      !name.value.equals(selected.access.household.name) &&
      !selected.access.household.name.equals(expectedName.value)
    )
      return { ok: false, error: "conflict" };
    const renamed = await this.households.renameSelectedForAdministrator({
      applicationUserId: input.principal.userId,
      household,
      expectedName: expectedName.value.value,
    });
    if (!renamed.ok) return renamed;
    return {
      ok: true,
      value: {
        householdId: renamed.value.household.id,
        name: renamed.value.household.name,
        changed: renamed.value.changed,
      },
    };
  }
}
