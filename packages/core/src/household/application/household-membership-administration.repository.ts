import type { Result, Uuid } from "@home-os/kernel";

export type HouseholdMembershipRoleChange = {
  role: "administrator" | "member";
  changed: boolean;
};

export type HouseholdMembershipRemoval = { changed: boolean };
export type HouseholdMembershipExit = { changed: boolean };

export type HouseholdMembershipAdministrationError =
  | "account-inactive"
  | "not-authorized"
  | "target-not-member"
  | "not-selected"
  | "invalid-role"
  | "last-active-administrator"
  | "conflict"
  | "invalid-target";

/** Household-scoped, transactional membership mutations. */
export interface HouseholdMembershipAdministrationRepository {
  changeRole(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    role: "administrator" | "member";
    expectedRoleVersion: number;
    expectedActorRoleVersion: number;
  }): Promise<
    Result<
      HouseholdMembershipRoleChange,
      HouseholdMembershipAdministrationError
    >
  >;
  removeMember(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    expectedTargetRoleVersion: number;
    expectedActorRoleVersion: number;
    now: Date;
  }): Promise<
    Result<HouseholdMembershipRemoval, HouseholdMembershipAdministrationError>
  >;
  leaveHousehold(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    membershipId: Uuid;
    expectedRoleVersion: number;
    now: Date;
  }): Promise<
    Result<HouseholdMembershipExit, HouseholdMembershipAdministrationError>
  >;
}
