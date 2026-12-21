import type { Result, Uuid } from "@home-os/kernel";
import type { Household } from "./household";
import type { HouseholdMembership } from "./household-membership";

export type HouseholdAccess = {
  household: Household;
  membership: HouseholdMembership;
};

export type HouseholdResolution =
  | { status: "selected"; access: HouseholdAccess }
  | { status: "onboarding" }
  | { status: "selection-unavailable" };

/** Persistence owns the atomic household and initial administrator write. */
export interface HouseholdRepository {
  createWithInitialAdministrator(input: {
    household: Household;
    applicationUserId: Uuid;
    requestKey: string;
  }): Promise<
    Result<
      Household,
      "account-inactive" | "idempotency-conflict" | "onboarding-complete"
    >
  >;

  resolveSelectionForMemberId(
    applicationUserId: Uuid,
  ): Promise<HouseholdResolution>;
}
