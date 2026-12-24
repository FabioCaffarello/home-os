import type { ApplicationUserId } from "@home-os/core/identity";
import { Entity, type Result } from "@home-os/kernel";
import type { HouseholdId } from "./household-id";
import type { HouseholdMembershipId } from "./household-membership-id";

export type HouseholdRole = "administrator" | "member";

export function isHouseholdRole(value: unknown): value is HouseholdRole {
  return value === "administrator" || value === "member";
}

/** Authorization belongs to a household-user relationship, not the account. */
export class HouseholdMembership extends Entity<HouseholdMembershipId> {
  constructor(
    id: HouseholdMembershipId,
    readonly householdId: HouseholdId,
    readonly applicationUserId: ApplicationUserId,
    readonly role: HouseholdRole,
    readonly roleVersion = 1,
    readonly selected = false,
  ) {
    super(id);
    if (!isHouseholdRole(role))
      throw new RangeError("Household membership role is invalid");
    if (!Number.isSafeInteger(roleVersion) || roleVersion < 1)
      throw new RangeError(
        "Household membership role version must be positive",
      );
    Object.freeze(this);
  }

  changeRole(
    role: unknown,
  ): Result<
    { membership: HouseholdMembership; changed: boolean },
    "invalid-role"
  > {
    if (!isHouseholdRole(role)) return { ok: false, error: "invalid-role" };
    if (role === this.role)
      return { ok: true, value: { membership: this, changed: false } };
    if (this.roleVersion === Number.MAX_SAFE_INTEGER)
      throw new RangeError("Household membership role version is exhausted");
    return {
      ok: true,
      value: {
        membership: new HouseholdMembership(
          this.id,
          this.householdId,
          this.applicationUserId,
          role,
          this.roleVersion + 1,
          this.selected,
        ),
        changed: true,
      },
    };
  }

  canAccessHousehold(householdId: HouseholdId): boolean {
    return this.householdId.equals(householdId);
  }

  canAdministerHousehold(householdId: HouseholdId): boolean {
    return (
      this.canAccessHousehold(householdId) && this.role === "administrator"
    );
  }

  toJSON(): unknown {
    return {
      id: this.id.toString(),
      householdId: this.householdId.toString(),
      applicationUserId: this.applicationUserId.toString(),
      role: this.role,
      roleVersion: this.roleVersion,
      selected: this.selected,
    };
  }
}
