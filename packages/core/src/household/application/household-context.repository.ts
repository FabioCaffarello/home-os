import type { Result, Uuid } from "@home-os/kernel";
import type { HouseholdAccess } from "./household.repository";

export type HouseholdMembershipContext = HouseholdAccess & {
  selected: boolean;
};

export type MyHouseholdsResolution =
  | { status: "available"; households: HouseholdMembershipContext[] }
  | { status: "onboarding" }
  | { status: "selection-unavailable" }
  | { status: "account-inactive" };

export type HouseholdSelectionResult = {
  householdId: Uuid;
  changed: boolean;
};

export type HouseholdSelectionError =
  "account-inactive" | "not-member" | "conflict";

export interface HouseholdContextRepository {
  listMyHouseholds(applicationUserId: Uuid): Promise<MyHouseholdsResolution>;
  selectMyHousehold(input: {
    applicationUserId: Uuid;
    householdId: Uuid;
  }): Promise<Result<HouseholdSelectionResult, HouseholdSelectionError>>;
}
