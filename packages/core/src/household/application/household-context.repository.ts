import type { Uuid } from "@home-os/kernel";
import type { HouseholdAccess } from "./household.repository";

export type HouseholdMembershipContext = HouseholdAccess & {
  selected: boolean;
};

export type MyHouseholdsResolution =
  | { status: "available"; households: HouseholdMembershipContext[] }
  | { status: "onboarding" }
  | { status: "selection-unavailable" }
  | { status: "account-inactive" };

export interface HouseholdContextRepository {
  listMyHouseholds(applicationUserId: Uuid): Promise<MyHouseholdsResolution>;
}
