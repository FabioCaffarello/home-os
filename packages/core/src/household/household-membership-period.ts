import { type Uuid, Entity } from "@home-os/kernel";
import type { HouseholdRole } from "./household-membership";

export type HouseholdMembershipEndReason = "admin-removed" | "voluntary-exit";

/** One historical period of a user's relationship with a Household. */
export class HouseholdMembershipPeriod extends Entity<Uuid> {
  constructor(
    id: Uuid,
    readonly householdId: Uuid,
    readonly applicationUserId: Uuid,
    readonly role: HouseholdRole,
    readonly createdAt: Date,
    readonly endedAt: Date | null,
    readonly endedByUserId: Uuid | null,
    readonly endReason: HouseholdMembershipEndReason | null,
  ) {
    super(id);
    const ended = endedAt !== null;
    if (
      ended !== (endedByUserId !== null) ||
      ended !== (endReason !== null) ||
      (endedAt && endedAt < createdAt)
    )
      throw new RangeError("Household membership period end state is invalid");
    Object.freeze(this);
  }

  get active(): boolean {
    return this.endedAt === null;
  }

  toJSON(): unknown {
    return {
      id: this.id.toString(),
      householdId: this.householdId.toString(),
      applicationUserId: this.applicationUserId.toString(),
      role: this.role,
      createdAt: this.createdAt.toISOString(),
      endedAt: this.endedAt?.toISOString() ?? null,
      endedByUserId: this.endedByUserId?.toString() ?? null,
      endReason: this.endReason,
    };
  }
}
