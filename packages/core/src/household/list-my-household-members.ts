import type { Result } from "@home-os/kernel";
import type { AuthenticatedPrincipal } from "../identity/application-user.repository";
import {
  HOUSEHOLD_DIRECTORY_PAGE_SIZE,
  type HouseholdDirectoryResolution,
} from "./household.repository";
import type { HouseholdRepository } from "./household.repository";

export type ListMyHouseholdMembersError = "invalid-page";

/** Reads one bounded page from the caller's active, selected Household. */
export class ListMyHouseholdMembers {
  constructor(private readonly households: HouseholdRepository) {}

  execute(
    principal: AuthenticatedPrincipal,
    input: { page: number },
  ): Promise<
    Result<HouseholdDirectoryResolution, ListMyHouseholdMembersError>
  > {
    if (
      !Number.isSafeInteger(input.page) ||
      input.page < 1 ||
      !Number.isSafeInteger((input.page - 1) * HOUSEHOLD_DIRECTORY_PAGE_SIZE)
    )
      return Promise.resolve({ ok: false, error: "invalid-page" });

    return this.households
      .listMyHouseholdMembers({
        applicationUserId: principal.userId,
        page: input.page,
      })
      .then((value) => ({ ok: true, value }));
  }
}
