import type {
  HouseholdMembershipAdministrationRepository,
  HouseholdMembershipRole,
} from "@home-os/core";
import type { openDatabase } from "@home-os/database";
import type { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";

type Database = ReturnType<typeof openDatabase>["db"];

export class PostgresHouseholdMembershipAdministrationRepository
  implements HouseholdMembershipAdministrationRepository
{
  constructor(private readonly database: Database) {}

  async changeRole(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    role: HouseholdMembershipRole;
    expectedRoleVersion: number;
    expectedActorRoleVersion: number;
  }) {
    const rows = await this.database.execute<{ outcome: string }>(sql`
      select public.change_household_member_role(
        ${input.actorUserId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        ${input.targetUserId.toString()}::uuid,
        ${input.membershipId.toString()}::uuid,
        ${input.role},
        ${input.expectedRoleVersion},
        ${input.expectedActorRoleVersion}
      ) as outcome
    `);
    const outcome = rows.rows[0]?.outcome;
    if (outcome === "account-inactive")
      return { ok: false as const, error: "account-inactive" as const };
    if (outcome === "not-authorized")
      return { ok: false as const, error: "not-authorized" as const };
    if (outcome === "target-not-member")
      return { ok: false as const, error: "target-not-member" as const };
    if (outcome === "not-selected")
      return { ok: false as const, error: "not-selected" as const };
    if (outcome === "last-active-administrator")
      return {
        ok: false as const,
        error: "last-active-administrator" as const,
      };
    if (outcome === "invalid-role")
      return { ok: false as const, error: "invalid-role" as const };
    if (outcome === "conflict")
      return { ok: false as const, error: "conflict" as const };
    if (outcome !== "changed" && outcome !== "unchanged")
      throw new Error("Household membership role change returned no outcome");
    return {
      ok: true as const,
      value: { role: input.role, changed: outcome === "changed" },
    };
  }

  async removeMember(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    expectedTargetRoleVersion: number;
    expectedActorRoleVersion: number;
    now: Date;
  }) {
    const rows = await this.database.execute<{ outcome: string }>(sql`
      select public.remove_household_member(
        ${input.actorUserId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        ${input.targetUserId.toString()}::uuid,
        ${input.membershipId.toString()}::uuid,
        ${input.expectedActorRoleVersion},
        ${input.expectedTargetRoleVersion},
        ${input.now.toISOString()}::timestamptz
      ) as outcome
    `);
    const outcome = rows.rows[0]?.outcome;
    if (outcome === "account-inactive")
      return { ok: false as const, error: "account-inactive" as const };
    if (outcome === "not-authorized")
      return { ok: false as const, error: "not-authorized" as const };
    if (outcome === "target-not-member")
      return { ok: false as const, error: "target-not-member" as const };
    if (outcome === "not-selected")
      return { ok: false as const, error: "not-selected" as const };
    if (outcome === "last-active-administrator")
      return {
        ok: false as const,
        error: "last-active-administrator" as const,
      };
    if (outcome === "conflict")
      return { ok: false as const, error: "conflict" as const };
    if (outcome === "invalid-target")
      return { ok: false as const, error: "invalid-target" as const };
    if (outcome !== "removed" && outcome !== "already-removed")
      throw new Error("Household membership removal returned no outcome");
    return {
      ok: true as const,
      value: { changed: outcome === "removed" },
    };
  }

  async leaveHousehold(input: {
    actorUserId: Uuid;
    householdId: Uuid;
    membershipId: Uuid;
    expectedRoleVersion: number;
    now: Date;
  }) {
    const rows = await this.database.execute<{ outcome: string }>(sql`
      select public.leave_household_membership(
        ${input.actorUserId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        ${input.membershipId.toString()}::uuid,
        ${input.expectedRoleVersion},
        ${input.now.toISOString()}::timestamptz
      ) as outcome
    `);
    const outcome = rows.rows[0]?.outcome;
    if (outcome === "account-inactive")
      return { ok: false as const, error: "account-inactive" as const };
    if (outcome === "not-member")
      return { ok: false as const, error: "target-not-member" as const };
    if (outcome === "not-selected")
      return { ok: false as const, error: "not-selected" as const };
    if (outcome === "last-active-administrator")
      return {
        ok: false as const,
        error: "last-active-administrator" as const,
      };
    if (outcome === "conflict")
      return { ok: false as const, error: "conflict" as const };
    if (outcome !== "left" && outcome !== "already-left")
      throw new Error("Household membership exit returned no outcome");
    return { ok: true as const, value: { changed: outcome === "left" } };
  }
}
