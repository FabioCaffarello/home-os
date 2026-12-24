import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, UnitOfWork, Uuid } from "@home-os/kernel";
import { HouseholdId } from "../domain/household-id";
import { HouseholdName } from "../domain/household-name";
import type { HouseholdCommandRepositories } from "./household-command.repository";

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

/** Loads protected facts, applies the aggregate transition, then persists it. */
export class RenameHousehold {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCommandRepositories>,
  ) {}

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
    const householdId = new HouseholdId(input.householdId.toString());

    return this.unitOfWork.run<
      Result<RenameHouseholdResult, RenameHouseholdError>
    >(async ({ commands }) => {
      const state = await commands.lockProfileState({
        actorUserId: input.principal.userId,
        householdId,
      });
      if (!state.accountActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      if (!state.household)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const actor = state.memberships.find(
        (item) =>
          item.membership.applicationUserId.equals(input.principal.userId) &&
          item.membership.active,
      );
      if (
        !actor?.membership.active ||
        actor.membership.role !== "administrator"
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      if (!actor.membership.selected)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-selected" },
        };

      if (state.household.name.equals(name.value))
        return {
          kind: "commit",
          value: {
            ok: true,
            value: { householdId, name: state.household.name, changed: false },
          },
        };
      if (!state.household.name.equals(expectedName.value))
        return { kind: "rollback", value: { ok: false, error: "conflict" } };

      const household = state.household.rename(name.value);
      if (
        !(await commands.persistHouseholdName({
          actorUserId: input.principal.userId,
          household,
          expectedName: state.household.name.value,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return {
        kind: "commit",
        value: {
          ok: true,
          value: { householdId, name: household.name, changed: true },
        },
      };
    });
  }
}
