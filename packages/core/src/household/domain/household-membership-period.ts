import type { ApplicationUserId } from "@home-os/core/identity";
import { Entity, type Result } from "@home-os/kernel";
import type { HouseholdId } from "./household-id";
import { type HouseholdRole, isHouseholdRole } from "./household-membership";
import type { HouseholdMembershipId } from "./household-membership-id";

export type HouseholdMembershipEndReason = "admin-removed" | "voluntary-exit";

function isEndReason(value: unknown): value is HouseholdMembershipEndReason {
  return value === "admin-removed" || value === "voluntary-exit";
}

/** One historical period of a user's relationship with a Household. */
export class HouseholdMembershipPeriod extends Entity<HouseholdMembershipId> {
  private readonly createdAtMs: number;
  private readonly endedAtMs: number | null;

  constructor(
    id: HouseholdMembershipId,
    readonly householdId: HouseholdId,
    readonly applicationUserId: ApplicationUserId,
    readonly role: HouseholdRole,
    createdAt: Date,
    endedAt: Date | null,
    readonly endedByUserId: ApplicationUserId | null,
    readonly endReason: HouseholdMembershipEndReason | null,
  ) {
    super(id);
    const ended = endedAt !== null;
    if (
      !isHouseholdRole(role) ||
      ended !== (endedByUserId !== null) ||
      ended !== (endReason !== null) ||
      (endReason !== null && !isEndReason(endReason)) ||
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

  end(input: {
    endedAt: Date;
    endedByUserId: ApplicationUserId;
    reason: HouseholdMembershipEndReason;
  }): Result<HouseholdMembershipPeriod, "already-ended" | "invalid-end-time"> {
    if (!this.active) return { ok: false, error: "already-ended" };
    if (
      !Number.isFinite(input.endedAt.getTime()) ||
      input.endedAt.getTime() < this.createdAtMs
    )
      return { ok: false, error: "invalid-end-time" };
    return {
      ok: true,
      value: new HouseholdMembershipPeriod(
        this.id,
        this.householdId,
        this.applicationUserId,
        this.role,
        this.createdAt,
        input.endedAt,
        input.endedByUserId,
        input.reason,
      ),
    };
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
