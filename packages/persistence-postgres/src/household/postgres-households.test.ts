import { HouseholdId, HouseholdName } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import { describe, expect, it } from "vitest";
import { PersistedStateError } from "../persistence-error";
import { PostgresHouseholdRepository } from "./postgres-households";

describe("PostgresHouseholdRepository identity mapping", () => {
  it("preserves ApplicationUserId identity for directory rows", async () => {
    const userId = new ApplicationUserId(
      "123e4567-e89b-42d3-a456-426614174001",
    );
    const householdId = new HouseholdId("123e4567-e89b-42d3-a456-426614174000");
    const name = HouseholdName.parse("Casa Azul");
    if (!name.ok) throw new Error("Expected a valid household name");
    const row = {
      active: true,
      has_membership: true,
      onboarding_complete: true,
      household_id: householdId.toString(),
      household_name: name.value.value,
      viewer_role: "administrator",
      viewer_role_version: 1,
      viewer_membership_id: "123e4567-e89b-42d3-a456-426614174003",
      viewer_created_at: "2026-01-01T00:00:00.000Z",
      member_user_id: userId.toString(),
      member_role: "administrator",
      member_role_version: 1,
      member_membership_id: "123e4567-e89b-42d3-a456-426614174004",
      member_is_selected: true,
      member_created_at: "2026-01-01T00:00:00.000Z",
      identity_subject: "user_viewer_private_subject",
      member_active: true,
    };
    const database = {
      execute: async () => ({
        rows: [row],
      }),
    } as unknown as PostgresQueryExecutor;

    const result = await new PostgresHouseholdRepository(
      database,
    ).listMyHouseholdMembers({ applicationUserId: userId, page: 1 });

    expect(result.status).toBe("selected");
    if (result.status !== "selected") throw new Error("Expected selection");
    const member = result.members[0];
    if (!member) throw new Error("Expected the viewer in the directory");
    expect(member.membership.applicationUserId).toBeInstanceOf(
      ApplicationUserId,
    );
    expect(
      member.membership.applicationUserId.equals(
        result.access.membership.applicationUserId,
      ),
    ).toBe(true);

    const invalidDatabase = {
      execute: async () => ({ rows: [{ ...row, household_id: "not-a-uuid" }] }),
    } as unknown as PostgresQueryExecutor;
    await expect(
      new PostgresHouseholdRepository(invalidDatabase).listMyHouseholdMembers({
        applicationUserId: userId,
        page: 1,
      }),
    ).rejects.toBeInstanceOf(PersistedStateError);
  });
});
