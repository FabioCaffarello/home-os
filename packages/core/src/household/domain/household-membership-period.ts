import { Entity, type Uuid } from "@home-os/kernel";
import type { HouseholdRole } from "./household-membership";

export type HouseholdMembershipEndReason = "admin-removed" | "voluntary-exit";

/** One historical period of a user's relationship with a Household. */
export class HouseholdMembershipPeriod extends Entity<Uuid> {
  private readonly createdAtMs: number;
  private readonly endedAtMs: number | null;

  constructor(
    id: Uuid,
    readonly householdId: Uuid,
    readonly applicationUserId: Uuid,
    readonly role: HouseholdRole,
    createdAt: Date,
    endedAt: Date | null,
    readonly endedByUserId: Uuid | null,
    readonly endReason: HouseholdMembershipEndReason | null,
  ) {
    super(id);
    const ended = endedAt !== null;
    if (
      ended !== (endedByUserId !== null) ||
      ended !== (endReason !== null) ||
      (endedAt && endedAt < createdAt) ||
      !Number.isFinite(createdAt.getTime()) ||
      (endedAt !== null && !Number.isFinite(endedAt.getTime()))
    )
      throw new RangeError("Household membership period end state is invalid");
    this.createdAtMs = createdAt.getTime();
    this.endedAtMs = endedAt?.getTime() ?? null;
    Object.freeze(this);
  }

  get createdAt(): Date {
    return new Date(this.createdAtMs);
  }

  get endedAt(): Date | null {
    return this.endedAtMs === null ? null : new Date(this.endedAtMs);
  }

  get active(): boolean {
    return this.endedAtMs === null;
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
