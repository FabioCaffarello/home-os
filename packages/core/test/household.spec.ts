import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import {
  Household,
  HouseholdId,
  HouseholdMembership,
  HouseholdName,
} from "../src/household";

const householdId = new Uuid("123e4567-e89b-42d3-a456-426614174000");
const otherHouseholdId = new Uuid("123e4567-e89b-42d3-a456-426614174001");
const applicationUserId = new Uuid("123e4567-e89b-42d3-a456-426614174002");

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
    const administrator = new HouseholdMembership(
      new Uuid("123e4567-e89b-42d3-a456-426614174004"),
      householdId,
      applicationUserId,
      "administrator",
    );
    const member = new HouseholdMembership(
      new Uuid("123e4567-e89b-42d3-a456-426614174005"),
      householdId,
      new Uuid("123e4567-e89b-42d3-a456-426614174003"),
      "member",
    );

    expect(administrator.canAccessHousehold(householdId)).toBe(true);
    expect(administrator.canAdministerHousehold(householdId)).toBe(true);
    expect(member.canAccessHousehold(householdId)).toBe(true);
    expect(member.canAdministerHousehold(householdId)).toBe(false);
    expect(administrator.canAccessHousehold(otherHouseholdId)).toBe(false);
    expect(administrator.canAdministerHousehold(otherHouseholdId)).toBe(false);
  });

  it("keeps household identity and membership as separate domain concepts", () => {
    const name = HouseholdName.parse("Casa do Vale");
    if (!name.ok) throw new Error("Test household name must be valid");
    const household = new Household(
      new HouseholdId(householdId.toString()),
      name.value,
    );

    expect(household.toJSON()).toEqual({
      id: householdId.toString(),
      name: "Casa do Vale",
    });
    expect(
      new HouseholdMembership(
        new Uuid("123e4567-e89b-42d3-a456-426614174006"),
        householdId,
        applicationUserId,
        "administrator",
      ).toJSON(),
    ).toEqual({
      id: "123e4567-e89b-42d3-a456-426614174006",
      householdId: householdId.toString(),
      applicationUserId: applicationUserId.toString(),
      role: "administrator",
      roleVersion: 1,
    });
  });

  it("renames without changing the aggregate identity", () => {
    const initialName = HouseholdName.parse("Casa Azul");
    const nextName = HouseholdName.parse("Casa Verde");
    if (!initialName.ok || !nextName.ok)
      throw new Error("Test household names must be valid");
    const household = new Household(
      new HouseholdId(householdId.toString()),
      initialName.value,
    );

    const renamed = household.rename(nextName.value);

    expect(renamed).not.toBe(household);
    expect(renamed.id).toBe(household.id);
    expect(renamed.name.value).toBe("Casa Verde");
    expect(household.name.value).toBe("Casa Azul");
  });
});
