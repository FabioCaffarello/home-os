import { HouseholdName } from "@home-os/core/household";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

describe("Household domain", () => {
  it("normalizes whitespace and Unicode before validating a name", () => {
    const name = HouseholdName.parse("  Fami\u0301lia   de casa  ");

    expect(name).toEqual({ ok: true, value: expect.any(HouseholdName) });
    if (name.ok) expect(name.value.value).toBe("Família de casa");
  });

  it("rejects blank names and names over 80 Unicode code points", () => {
    expect(HouseholdName.parse(" \n\t ")).toEqual({
      ok: false,
      error: "empty",
    });
    expect(HouseholdName.parse("🙂".repeat(81))).toEqual({
      ok: false,
      error: "too-long",
    });
    expect(HouseholdName.parse("🙂".repeat(80)).ok).toBe(true);
    expect(HouseholdName.parse(" ".repeat(1025))).toEqual({
      ok: false,
      error: "too-long",
    });
  });

  it("keeps administrator authority within the household membership", () => {
    const scenario = new DomainTestScenario();
    const household = scenario.household();
    const administrator = scenario.membership({
      householdId: household.id,
      role: "administrator",
    });
    const member = scenario.membership({ householdId: household.id });

    expect(administrator.canAccessHousehold(household.id)).toBe(true);
    expect(administrator.canAdministerHousehold(household.id)).toBe(true);
    expect(member.canAccessHousehold(household.id)).toBe(true);
    expect(member.canAdministerHousehold(household.id)).toBe(false);
    const otherHousehold = scenario.household();
    expect(administrator.canAccessHousehold(otherHousehold.id)).toBe(false);
    expect(administrator.canAdministerHousehold(otherHousehold.id)).toBe(false);
  });

  it("keeps household identity and membership as separate domain concepts", () => {
    const scenario = new DomainTestScenario();
    const household = scenario.household("Casa do Vale");

    expect(household.toJSON()).toEqual({
      id: household.id.toString(),
      name: "Casa do Vale",
    });
    expect(
      scenario
        .membership({
          householdId: household.id,
          role: "administrator",
        })
        .toJSON(),
    ).toEqual({
      id: expect.any(String),
      householdId: household.id.toString(),
      applicationUserId: expect.any(String),
      role: "administrator",
      roleVersion: 1,
    });
  });

  it("renames without changing the aggregate identity", () => {
    const scenario = new DomainTestScenario();
    const initialName = HouseholdName.parse("Casa Azul");
    const nextName = HouseholdName.parse("Casa Verde");
    if (!initialName.ok || !nextName.ok)
      throw new Error("Test household names must be valid");
    const household = scenario.household("Casa Azul");

    const renamed = household.rename(nextName.value);

    expect(renamed).not.toBe(household);
    expect(renamed.id).toBe(household.id);
    expect(renamed.name.value).toBe("Casa Verde");
    expect(household.name.value).toBe("Casa Azul");
  });
});
