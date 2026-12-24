import { HouseholdMembershipPeriod } from "@home-os/core/household";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

describe("HouseholdMembershipPeriod", () => {
  it("represents an active period and an irreversible historical closure", () => {
    const scenario = new DomainTestScenario(
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const active = scenario.membershipPeriod();
    const ended = scenario.membershipPeriod({
      endedAt: new Date("2026-02-01T00:00:00.000Z"),
      endReason: "admin-removed",
    });
    expect(active.active).toBe(true);
    expect(ended.active).toBe(false);
    expect(ended.toJSON()).toMatchObject({ endReason: "admin-removed" });
  });

  it("protects temporal values from mutable Date references", () => {
    const scenario = new DomainTestScenario();
    const created = new Date("2026-01-01T00:00:00.000Z");
    const endedAt = new Date("2026-02-01T00:00:00.000Z");
    const period = scenario.membershipPeriod({
      createdAt: created,
      endedAt,
      endReason: "admin-removed",
    });

    created.setUTCFullYear(2020);
    endedAt.setUTCFullYear(2020);
    period.createdAt.setUTCFullYear(2021);
    period.endedAt?.setUTCFullYear(2021);
    expect(period.createdAt.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(period.endedAt?.toISOString()).toBe("2026-02-01T00:00:00.000Z");
  });

  it("rejects incomplete or chronologically inconsistent end state", () => {
    const scenario = new DomainTestScenario(
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const active = scenario.membershipPeriod();
    expect(
      () =>
        new HouseholdMembershipPeriod(
          active.id,
          active.householdId,
          active.applicationUserId,
          "member",
          active.createdAt,
          new Date("2026-02-01T00:00:00.000Z"),
          null,
          null,
        ),
    ).toThrow(/end state is invalid/u);
    expect(
      () =>
        new HouseholdMembershipPeriod(
          active.id,
          active.householdId,
          active.applicationUserId,
          "member",
          active.createdAt,
          new Date("2025-12-31T00:00:00.000Z"),
          scenario.applicationUser().build().id,
          "voluntary-exit",
        ),
    ).toThrow(/end state is invalid/u);
  });
});
