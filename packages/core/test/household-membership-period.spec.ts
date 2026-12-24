import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { HouseholdMembershipPeriod } from "../src/household";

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

  it("protects temporal values from mutable Date references", () => {
    const created = new Date("2026-01-01T00:00:00.000Z");
    const endedAt = new Date("2026-02-01T00:00:00.000Z");
    const period = new HouseholdMembershipPeriod(
      id,
      householdId,
      userId,
      "member",
      created,
      endedAt,
      adminId,
      "admin-removed",
    );

    created.setUTCFullYear(2020);
    endedAt.setUTCFullYear(2020);
    period.createdAt.setUTCFullYear(2021);
    period.endedAt?.setUTCFullYear(2021);
    expect(period.createdAt.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(period.endedAt?.toISOString()).toBe("2026-02-01T00:00:00.000Z");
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
