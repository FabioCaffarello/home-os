import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { HouseholdMembershipPeriod } from "../src";

const id = new Uuid("123e4567-e89b-42d3-a456-426614174000");
const householdId = new Uuid("123e4567-e89b-42d3-a456-426614174001");
const userId = new Uuid("123e4567-e89b-42d3-a456-426614174002");
const adminId = new Uuid("123e4567-e89b-42d3-a456-426614174003");
const createdAt = new Date("2026-01-01T00:00:00.000Z");

describe("HouseholdMembershipPeriod", () => {
  it("represents an active period and an irreversible historical closure", () => {
    const active = new HouseholdMembershipPeriod(
      id,
      householdId,
      userId,
      "member",
      createdAt,
      null,
      null,
      null,
    );
    const ended = new HouseholdMembershipPeriod(
      id,
      householdId,
      userId,
      "member",
      createdAt,
      new Date("2026-02-01T00:00:00.000Z"),
      adminId,
      "admin-removed",
    );
    expect(active.active).toBe(true);
    expect(ended.active).toBe(false);
    expect(ended.toJSON()).toMatchObject({ endReason: "admin-removed" });
  });

  it("rejects incomplete or chronologically inconsistent end state", () => {
    expect(
      () =>
        new HouseholdMembershipPeriod(
          id,
          householdId,
          userId,
          "member",
          createdAt,
          new Date("2026-02-01T00:00:00.000Z"),
          null,
          null,
        ),
    ).toThrow(/end state is invalid/u);
    expect(
      () =>
        new HouseholdMembershipPeriod(
          id,
          householdId,
          userId,
          "member",
          createdAt,
          new Date("2025-12-31T00:00:00.000Z"),
          adminId,
          "voluntary-exit",
        ),
    ).toThrow(/end state is invalid/u);
  });
});
