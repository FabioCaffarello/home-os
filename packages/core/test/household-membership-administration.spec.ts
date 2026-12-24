import {
  ChangeHouseholdMemberRole,
  Household,
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  HouseholdName,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { InMemoryHouseholdCommandStore } from "./support/household/in-memory-household-command-store";

const actorId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
const householdId = new Uuid("123e4567-e89b-42d3-a456-426614174001");
const targetId = new Uuid("123e4567-e89b-42d3-a456-426614174002");
const membershipId = new Uuid("123e4567-e89b-42d3-a456-426614174003");

describe("ChangeHouseholdMemberRole", () => {
  it("passes the authenticated actor and explicit Household target to persistence", async () => {
    const name = HouseholdName.parse("Casa Azul");
    if (!name.ok) throw new Error("Expected valid household name");
    const household = new Household(
      new HouseholdId(householdId.toString()),
      name.value,
    );
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(household);
    const actorMembership = new HouseholdMembership(
      new HouseholdMembershipId("123e4567-e89b-42d3-a456-426614174004"),
      household.id,
      actorId,
      "administrator",
      2,
      true,
    );
    const targetMembership = new HouseholdMembership(
      new HouseholdMembershipId(membershipId.toString()),
      household.id,
      new ApplicationUserId(targetId.toString()),
      "member",
      4,
      false,
    );
    store.seedMembership(actorMembership);
    store.seedMembership(targetMembership);
    const useCase = new ChangeHouseholdMemberRole(store);

    const result = await useCase.execute({
      principal: { userId: actorId },
      householdId,
      targetUserId: targetId,
      membershipId,
      role: "administrator",
      expectedRoleVersion: 4,
      expectedActorRoleVersion: 2,
    });

    expect(result).toEqual({
      ok: true,
      value: { role: "administrator", changed: true },
    });
    expect(store.getMembership(targetMembership.id)?.role).toBe(
      "administrator",
    );
  });

  it("preserves typed transaction conflicts from persistence", async () => {
    const name = HouseholdName.parse("Casa Azul");
    if (!name.ok) throw new Error("Expected valid household name");
    const household = new Household(
      new HouseholdId(householdId.toString()),
      name.value,
    );
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(household);
    const actorMembership = new HouseholdMembership(
      new HouseholdMembershipId(membershipId.toString()),
      household.id,
      actorId,
      "administrator",
      1,
      true,
    );
    store.seedMembership(actorMembership);

    const result = await new ChangeHouseholdMemberRole(store).execute({
      principal: { userId: actorId },
      householdId,
      targetUserId: actorId,
      membershipId,
      role: "member",
      expectedRoleVersion: 1,
      expectedActorRoleVersion: 1,
    });

    expect(result).toEqual({
      ok: false,
      error: "last-active-administrator",
    });
  });
});
