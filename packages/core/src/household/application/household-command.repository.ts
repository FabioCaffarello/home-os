import type { ApplicationUserId } from "@home-os/core/identity";
import type { Household } from "../domain/household";
import type { HouseholdId } from "../domain/household-id";
import type { HouseholdMembership } from "../domain/household-membership";
import type { HouseholdMembershipId } from "../domain/household-membership-id";

export type HouseholdCommandMembership = {
  membership: HouseholdMembership;
  accountActive: boolean;
};

export type HouseholdProfileCommandState = {
  accountActive: boolean;
  household: Household | null;
  memberships: HouseholdCommandMembership[];
};

export type HouseholdSelectionCommandState = {
  accountActive: boolean;
  memberships: Array<{
    household: Household;
    membership: HouseholdMembership;
  }>;
};

export type HouseholdMembershipCommandState = {
  actorActive: boolean;
  household: Household | null;
  memberships: HouseholdCommandMembership[];
};

/** Transaction-scoped facts and narrow persistence for Household commands. */
export interface HouseholdCommandRepository {
  lockProfileState(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
  }): Promise<HouseholdProfileCommandState>;

  lockSelectionState(
    applicationUserId: ApplicationUserId,
  ): Promise<HouseholdSelectionCommandState>;

  lockMembershipState(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
    targetUserId: ApplicationUserId;
    targetMembershipId: HouseholdMembershipId;
  }): Promise<HouseholdMembershipCommandState>;

  persistHouseholdName(input: {
    actorUserId: ApplicationUserId;
    household: Household;
    expectedName: string;
  }): Promise<boolean>;

  persistSelection(input: {
    applicationUserId: ApplicationUserId;
    householdId: HouseholdId;
    expectedSelectedMembershipId: HouseholdMembershipId | null;
  }): Promise<boolean>;

  persistRole(input: {
    actorUserId: ApplicationUserId;
    expectedActorRoleVersion: number;
    membership: HouseholdMembership;
    expectedRoleVersion: number;
  }): Promise<boolean>;

  persistMembershipEnd(input: {
    actorUserId: ApplicationUserId;
    expectedActorRoleVersion: number;
    membership: HouseholdMembership;
    expectedRoleVersion: number;
  }): Promise<boolean>;
}

export type HouseholdCommandRepositories = {
  commands: HouseholdCommandRepository;
};
