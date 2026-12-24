import { HouseholdMembership } from "@home-os/core/household";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

describe("HouseholdMembership", () => {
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

  it("ends an active period once while preserving its exact identity and history", () => {
    const scenario = new DomainTestScenario(
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const active = scenario.membershipPeriod();
    const actor = scenario.applicationUser().build().id;
    const ended = active.end({
      endedAt: new Date("2026-01-02T00:00:00.000Z"),
      endedByUserId: actor,
      reason: "voluntary-exit",
    });

    expect(ended.ok).toBe(true);
    if (!ended.ok) throw new Error("Expected membership period to end");
    expect(ended.value.id).toBe(active.id);
    expect(ended.value.householdId).toBe(active.householdId);
    expect(ended.value.applicationUserId).toBe(active.applicationUserId);
    expect(ended.value.endedByUserId).toBe(actor);
    expect(ended.value.active).toBe(false);
    expect(
      ended.value.end({
        endedAt: new Date("2026-01-03T00:00:00.000Z"),
        endedByUserId: actor,
        reason: "admin-removed",
      }),
    ).toEqual({ ok: false, error: "already-ended" });
    expect(ended.value.changeRole("member")).toEqual({
      ok: false,
      error: "ended",
    });
    expect(ended.value.setSelected(true)).toEqual({
      ok: false,
      error: "ended",
    });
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
        new HouseholdMembership(
          active.id,
          active.householdId,
          active.applicationUserId,
          "member",
          1,
          false,
          active.createdAt,
          new Date("2026-02-01T00:00:00.000Z"),
          null,
          null,
        ),
    ).toThrow(/end state is invalid/u);
    expect(
      () =>
        new HouseholdMembership(
          active.id,
          active.householdId,
          active.applicationUserId,
          "member",
          1,
          false,
          active.createdAt,
          new Date("2025-12-31T00:00:00.000Z"),
          scenario.applicationUser().build().id,
          "voluntary-exit",
        ),
    ).toThrow(/end state is invalid/u);
  });
});
