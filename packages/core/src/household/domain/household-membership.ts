import { ApplicationUserId } from "@home-os/core/identity";
import { Entity, type Result } from "@home-os/kernel";
import { HouseholdId } from "./household-id";
import { HouseholdMembershipId } from "./household-membership-id";

export type HouseholdRole = "administrator" | "member";
export type HouseholdMembershipEndReason = "admin-removed" | "voluntary-exit";
const MAX_PERSISTED_ROLE_VERSION = 2_147_483_647;

export function isHouseholdRole(value: unknown): value is HouseholdRole {
  return value === "administrator" || value === "member";
}

/** Authorization belongs to a household-user relationship, not the account. */
export class HouseholdMembership extends Entity<HouseholdMembershipId> {
  private readonly createdAtMs: number;
  private readonly endedAtMs: number | null;
  constructor(
    id: HouseholdMembershipId,
    readonly householdId: HouseholdId,
    readonly applicationUserId: ApplicationUserId,
    readonly role: HouseholdRole,
    readonly roleVersion = 1,
    readonly selected = false,
    createdAt: Date = new Date(),
    endedAt: Date | null = null,
    readonly endedByUserId: ApplicationUserId | null = null,
    readonly endReason: HouseholdMembershipEndReason | null = null,
  ) {
    super(id);
    if (
      !(id instanceof HouseholdMembershipId) ||
      !(householdId instanceof HouseholdId) ||
      !(applicationUserId instanceof ApplicationUserId) ||
      (endedByUserId !== null && !(endedByUserId instanceof ApplicationUserId))
    )
      throw new TypeError("Household membership identity is inconsistent");
    if (!isHouseholdRole(role))
      throw new RangeError("Household membership role is invalid");
    if (
      !Number.isInteger(roleVersion) ||
      roleVersion < 1 ||
      roleVersion > MAX_PERSISTED_ROLE_VERSION
    )
      throw new RangeError(
        "Household membership role version must be positive",
      );
    const ended = endedAt !== null;
    if (
      !Number.isFinite(createdAt.getTime()) ||
      (endedAt !== null &&
        (!Number.isFinite(endedAt.getTime()) || endedAt < createdAt)) ||
      ended !== (endedByUserId !== null) ||
      ended !== (endReason !== null) ||
      (endReason !== null &&
        endReason !== "admin-removed" &&
        endReason !== "voluntary-exit") ||
      (ended && selected)
    )
      throw new RangeError("Household membership period end state is invalid");
    this.createdAtMs = createdAt.getTime();
    this.endedAtMs = endedAt?.getTime() ?? null;
    Object.freeze(this);
  }

  static create(input: {
    id: HouseholdMembershipId;
    householdId: HouseholdId;
    applicationUserId: ApplicationUserId;
    role: HouseholdRole;
    createdAt: Date;
    selected?: boolean;
  }): HouseholdMembership {
    return new HouseholdMembership(
      input.id,
      input.householdId,
      input.applicationUserId,
      input.role,
      1,
      input.selected ?? false,
      input.createdAt,
    );
  }

  static reconstitute(input: {
    id: HouseholdMembershipId;
    householdId: HouseholdId;
    applicationUserId: ApplicationUserId;
    role: unknown;
    roleVersion: number;
    selected: boolean;
    createdAt: Date;
    endedAt: Date | null;
    endedByUserId: ApplicationUserId | null;
    endReason: unknown;
  }): HouseholdMembership {
    if (
      !isHouseholdRole(input.role) ||
      (input.endReason !== null &&
        input.endReason !== "admin-removed" &&
        input.endReason !== "voluntary-exit")
    )
      throw new RangeError("Persisted Household membership is invalid");
    return new HouseholdMembership(
      input.id,
      input.householdId,
      input.applicationUserId,
      input.role,
      input.roleVersion,
      input.selected,
      input.createdAt,
      input.endedAt,
      input.endedByUserId,
      input.endReason,
    );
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

  changeRole(
    role: unknown,
  ): Result<
    { membership: HouseholdMembership; changed: boolean },
    "invalid-role" | "ended"
  > {
    if (!isHouseholdRole(role)) return { ok: false, error: "invalid-role" };
    if (!this.active) return { ok: false, error: "ended" };
    if (role === this.role)
      return { ok: true, value: { membership: this, changed: false } };
    if (this.roleVersion === MAX_PERSISTED_ROLE_VERSION)
      throw new RangeError("Household membership role version is exhausted");
    return {
      ok: true,
      value: {
        membership: HouseholdMembership.reconstitute({
          id: this.id,
          householdId: this.householdId,
          applicationUserId: this.applicationUserId,
          role,
          roleVersion: this.roleVersion + 1,
          selected: this.selected,
          createdAt: this.createdAt,
          endedAt: this.endedAt,
          endedByUserId: this.endedByUserId,
          endReason: this.endReason,
        }),
        changed: true,
      },
    };
  }

  setSelected(selected: boolean): Result<HouseholdMembership, "ended"> {
    if (selected && !this.active) return { ok: false, error: "ended" };
    if (selected === this.selected) return { ok: true, value: this };
    return {
      ok: true,
      value: HouseholdMembership.reconstitute({
        id: this.id,
        householdId: this.householdId,
        applicationUserId: this.applicationUserId,
        role: this.role,
        roleVersion: this.roleVersion,
        selected,
        createdAt: this.createdAt,
        endedAt: this.endedAt,
        endedByUserId: this.endedByUserId,
        endReason: this.endReason,
      }),
    };
  }

  end(input: {
    endedAt: Date;
    endedByUserId: ApplicationUserId;
    reason: HouseholdMembershipEndReason;
  }): Result<HouseholdMembership, "already-ended" | "invalid-end-time"> {
    if (!this.active) return { ok: false, error: "already-ended" };
    if (
      !Number.isFinite(input.endedAt.getTime()) ||
      input.endedAt.getTime() < this.createdAtMs
    )
      return { ok: false, error: "invalid-end-time" };
    return {
      ok: true,
      value: HouseholdMembership.reconstitute({
        id: this.id,
        householdId: this.householdId,
        applicationUserId: this.applicationUserId,
        role: this.role,
        roleVersion: this.roleVersion,
        selected: false,
        createdAt: this.createdAt,
        endedAt: input.endedAt,
        endedByUserId: input.endedByUserId,
        endReason: input.reason,
      }),
    };
  }

  canAccessHousehold(householdId: HouseholdId): boolean {
    return this.householdId.equals(householdId);
  }

  canAdministerHousehold(householdId: HouseholdId): boolean {
    return (
      this.active &&
      this.canAccessHousehold(householdId) &&
      this.role === "administrator"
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
      createdAt: this.createdAt.toISOString(),
      endedAt: this.endedAt?.toISOString() ?? null,
      endedByUserId: this.endedByUserId?.toString() ?? null,
      endReason: this.endReason,
    };
  }
}
