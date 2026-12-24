import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, Uuid } from "@home-os/kernel";
import { Household } from "../domain/household";
import { HouseholdId } from "../domain/household-id";
import { HouseholdName } from "../domain/household-name";
import type { HouseholdRepository } from "./household.repository";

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
  constructor(private readonly households: HouseholdRepository) {}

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
    const household = new Household(
      new HouseholdId(input.householdId.toString()),
      expectedName.value,
    ).rename(name.value);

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
