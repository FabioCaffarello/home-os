import { type Uuid, ValueObject } from "@home-os/kernel";

export type HouseholdRole = "administrator" | "member";

/** Authorization belongs to a household-user relationship, not the account. */
export class HouseholdMembership extends ValueObject {
  constructor(
    readonly householdId: Uuid,
    readonly applicationUserId: Uuid,
    readonly role: HouseholdRole,
  ) {
    super();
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
      householdId: this.householdId.toString(),
      applicationUserId: this.applicationUserId.toString(),
      role: this.role,
    };
  }
}
