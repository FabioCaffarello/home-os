import { type Uuid, Entity } from "@home-os/kernel";

export type HouseholdRole = "administrator" | "member";

/** Authorization belongs to a household-user relationship, not the account. */
export class HouseholdMembership extends Entity<Uuid> {
  constructor(
    id: Uuid,
    readonly householdId: Uuid,
    readonly applicationUserId: Uuid,
    readonly role: HouseholdRole,
    readonly roleVersion = 1,
  ) {
    super(id);
    if (!Number.isSafeInteger(roleVersion) || roleVersion < 1)
      throw new RangeError(
        "Household membership role version must be positive",
      );
    Object.freeze(this);
  }

  canAccessHousehold(householdId: Uuid): boolean {
    return this.householdId.equals(householdId);
  }

  canAdministerHousehold(householdId: Uuid): boolean {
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
    };
  }
}
