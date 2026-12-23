import type { Result, Uuid } from "@home-os/kernel";
import type { IdentitySubject } from "../identity/identity-subject";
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

export type HouseholdRenameResult = {
  household: Household;
  changed: boolean;
};

export type HouseholdRenameError =
  "account-inactive" | "not-authorized" | "not-selected" | "conflict";

export type HouseholdDirectoryMember = {
  membership: HouseholdMembership;
  identitySubject: IdentitySubject;
  active: boolean;
};

export type HouseholdDirectoryResolution =
  | {
      status: "selected";
      access: HouseholdAccess;
      members: HouseholdDirectoryMember[];
      page: number;
      hasMore: boolean;
    }
  | { status: "onboarding" }
  | { status: "selection-unavailable" }
  | { status: "account-inactive" };

export const HOUSEHOLD_DIRECTORY_PAGE_SIZE = 50;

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

  renameSelectedForAdministrator(input: {
    applicationUserId: Uuid;
    household: Household;
    expectedName: string;
  }): Promise<Result<HouseholdRenameResult, HouseholdRenameError>>;

  listMyHouseholdMembers(input: {
    applicationUserId: Uuid;
    page: number;
  }): Promise<HouseholdDirectoryResolution>;
}
