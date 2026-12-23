import type { Result, Uuid } from "@home-os/kernel";

export type HouseholdMembershipRoleChange = {
  role: "administrator" | "member";
  changed: boolean;
};

export type HouseholdMembershipAdministrationError =
  | "account-inactive"
  | "not-authorized"
  | "target-not-member"
  | "not-selected"
  | "invalid-role"
  | "last-active-administrator"
  | "conflict";

/** Household-scoped, transactional membership mutations. */
export interface HouseholdMembershipAdministrationRepository {
  changeRole(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    targetUserId: Uuid;
    role: "administrator" | "member";
    expectedRoleVersion: number;
    expectedActorRoleVersion: number;
  }): Promise<
    Result<
      HouseholdMembershipRoleChange,
      HouseholdMembershipAdministrationError
    >
  >;
}
