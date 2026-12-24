import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import { describe, expect, it } from "vitest";
import { PersistedStateError } from "../persistence-error";
import { PostgresHouseholdCommandRepository } from "./postgres-household-commands";

const userId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174001");
const householdId = new HouseholdId("123e4567-e89b-42d3-a456-426614174002");

function sequentialDatabase(rows: unknown[]): PostgresQueryExecutor {
  let index = 0;
  return {
    execute: async () => ({ rows: [rows[index++]] }),
  } as unknown as PostgresQueryExecutor;
}

describe("PostgresHouseholdCommandRepository reconstitution", () => {
  it("preserves exact period identity, role version, selection, and closure evidence", async () => {
    const repository = new PostgresHouseholdCommandRepository(
      sequentialDatabase([
        { locked: true },
        { active: true },
        { id: householdId.toString(), name: "Casa Azul" },
        {
          id: "123e4567-e89b-42d3-a456-426614174003",
          household_id: householdId.toString(),
          application_user_id: userId.toString(),
          role: "administrator",
          role_version: 4,
          is_selected: false,
          created_at: "2026-12-24T12:00:00.000Z",
          ended_at: "2026-12-24T13:00:00.000Z",
          ended_by_user_id: userId.toString(),
          end_reason: "admin-removed",
          account_active: true,
        },
      ]),
    );
    const state = await repository.lockMembershipState({
      actorUserId: userId,
      householdId,
      targetUserId: userId,
      targetMembershipId: new HouseholdMembershipId(
        "123e4567-e89b-42d3-a456-426614174003",
      ),
    });
    const membership = state.memberships[0]?.membership;
    expect(state.household?.id.equals(householdId)).toBe(true);
    expect(membership?.id).toBeInstanceOf(HouseholdMembershipId);
    expect(membership?.roleVersion).toBe(4);
    expect(membership?.active).toBe(false);
    expect(membership?.endedByUserId?.equals(userId)).toBe(true);
    expect(membership?.endReason).toBe("admin-removed");
  });

  it("fails closed on invalid persisted roles", async () => {
    const repository = new PostgresHouseholdCommandRepository(
      sequentialDatabase([
        { locked: true },
        { active: true },
        { id: householdId.toString(), name: "Casa Azul" },
        {
          id: "123e4567-e89b-42d3-a456-426614174003",
          household_id: householdId.toString(),
          application_user_id: userId.toString(),
          role: "owner",
          role_version: 1,
          is_selected: true,
          created_at: "2026-12-24T12:00:00.000Z",
          ended_at: null,
          ended_by_user_id: null,
          end_reason: null,
          account_active: true,
        },
      ]),
    );
    await expect(
      repository.lockMembershipState({
        actorUserId: userId,
        householdId,
        targetUserId: userId,
        targetMembershipId: new HouseholdMembershipId(
          "123e4567-e89b-42d3-a456-426614174003",
        ),
      }),
    ).rejects.toBeInstanceOf(PersistedStateError);
  });
});
