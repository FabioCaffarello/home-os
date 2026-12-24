import type { HouseholdRole } from "@home-os/core/household";
import {
  ChangeHouseholdMemberRole,
  type HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  LeaveHousehold,
  RemoveHouseholdMember,
  SelectMyHousehold,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";
import { InMemoryHouseholdCommandStore } from "./support/household/in-memory-household-command-store";

function membership(
  scenario: DomainTestScenario,
  input: {
    householdId: HouseholdId;
    userId: ApplicationUserId;
    role: "administrator" | "member";
    selected?: boolean;
    roleVersion?: number;
  },
) {
  return new HouseholdMembership(
    new HouseholdMembershipId(scenario.uuid().toString()),
    input.householdId,
    input.userId,
    input.role,
    input.roleVersion ?? 1,
    input.selected ?? false,
    scenario.clock.now(),
  );
}

describe("Household transactional command use cases", () => {
  it("switches only between explicit active memberships and persists one selection", async () => {
    const scenario = new DomainTestScenario();
    const user = scenario.applicationUser().build();
    const first = scenario.household("Casa um");
    const second = scenario.household("Casa dois");
    const firstMembership = membership(scenario, {
      householdId: first.id,
      userId: user.id,
      role: "administrator",
      selected: true,
    });
    const secondMembership = membership(scenario, {
      householdId: second.id,
      userId: user.id,
      role: "member",
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(first);
    store.seedHousehold(second);
    store.seedMembership(firstMembership);
    store.seedMembership(secondMembership);

    await expect(
      new SelectMyHousehold(store).execute({ userId: user.id }, second.id),
    ).resolves.toEqual({
      ok: true,
      value: { householdId: second.id, changed: true },
    });
    expect(store.getMembership(firstMembership.id)?.selected).toBe(false);
    expect(store.getMembership(secondMembership.id)?.selected).toBe(true);
  });

  it("increments the exact membership role version through the domain transition", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const target = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
      roleVersion: 3,
    });
    const targetMembership = membership(scenario, {
      householdId: house.id,
      userId: target.id,
      role: "member",
      roleVersion: 5,
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);
    store.seedMembership(targetMembership);

    await expect(
      new ChangeHouseholdMemberRole(store).execute({
        principal: { userId: actor.id },
        householdId: house.id,
        targetUserId: target.id,
        membershipId: targetMembership.id,
        role: "administrator",
        expectedRoleVersion: 5,
        expectedActorRoleVersion: 3,
      }),
    ).resolves.toEqual({
      ok: true,
      value: { role: "administrator", changed: true },
    });
    const changed = store.getMembership(targetMembership.id);
    expect(changed?.roleVersion).toBe(6);
    expect(changed?.id.equals(targetMembership.id)).toBe(true);
  });

  it("ends an exact membership period, clears selection, and preserves replay history", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const target = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
    });
    const targetMembership = membership(scenario, {
      householdId: house.id,
      userId: target.id,
      role: "member",
      selected: true,
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);
    store.seedMembership(targetMembership);
    scenario.clock.advanceBy(1_000);
    const endedAt = scenario.clock.now();
    const useCase = new RemoveHouseholdMember(store, () => endedAt);
    const command = {
      principal: { userId: actor.id },
      householdId: house.id,
      targetUserId: target.id,
      membershipId: targetMembership.id,
      expectedTargetRoleVersion: 1,
      expectedActorRoleVersion: 1,
    };

    await expect(useCase.execute(command)).resolves.toEqual({
      ok: true,
      value: { changed: true },
    });
    const ended = store.getMembership(targetMembership.id);
    expect(ended?.active).toBe(false);
    expect(ended?.selected).toBe(false);
    expect(ended?.endReason).toBe("admin-removed");
    expect(ended?.endedByUserId?.equals(actor.id)).toBe(true);
    await expect(useCase.execute(command)).resolves.toEqual({
      ok: true,
      value: { changed: false },
    });
  });

  it("protects the last active administrator and leaves the persisted period untouched", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);

    await expect(
      new LeaveHousehold(store, () => scenario.clock.now()).execute({
        principal: { userId: actor.id },
        householdId: house.id,
        membershipId: actorMembership.id,
        expectedRoleVersion: actorMembership.roleVersion,
      }),
    ).resolves.toEqual({ ok: false, error: "last-active-administrator" });
    expect(store.getMembership(actorMembership.id)).toBe(actorMembership);
  });

  it("rejects stale actor and target versions, invalid roles, and inactive targets", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const activeTarget = scenario.applicationUser().build();
    const inactiveTarget = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
      roleVersion: 4,
    });
    const activeMembership = membership(scenario, {
      householdId: house.id,
      userId: activeTarget.id,
      role: "member",
      roleVersion: 2,
    });
    const inactiveMembership = membership(scenario, {
      householdId: house.id,
      userId: inactiveTarget.id,
      role: "member",
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);
    store.seedMembership(activeMembership);
    store.seedMembership(inactiveMembership, false);
    const useCase = new ChangeHouseholdMemberRole(store);
    const command = {
      principal: { userId: actor.id },
      householdId: house.id,
      targetUserId: activeTarget.id,
      membershipId: activeMembership.id,
      role: "administrator" as HouseholdRole,
      expectedRoleVersion: 2,
      expectedActorRoleVersion: 4,
    };

    await expect(
      useCase.execute({ ...command, expectedActorRoleVersion: 3 }),
    ).resolves.toEqual({ ok: false, error: "conflict" });
    await expect(
      useCase.execute({ ...command, expectedRoleVersion: 1 }),
    ).resolves.toEqual({ ok: false, error: "conflict" });
    await expect(
      useCase.execute({ ...command, role: "owner" as HouseholdRole }),
    ).resolves.toEqual({ ok: false, error: "invalid-role" });
    await expect(
      useCase.execute({
        ...command,
        targetUserId: inactiveTarget.id,
        membershipId: inactiveMembership.id,
      }),
    ).resolves.toEqual({ ok: false, error: "not-authorized" });
    expect(store.getMembership(activeMembership.id)?.roleVersion).toBe(2);
  });

  it("keeps role no-op replay idempotent and rejects administrative self-removal", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const target = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
    });
    const targetMembership = membership(scenario, {
      householdId: house.id,
      userId: target.id,
      role: "administrator",
      roleVersion: 8,
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);
    store.seedMembership(targetMembership);

    await expect(
      new ChangeHouseholdMemberRole(store).execute({
        principal: { userId: actor.id },
        householdId: house.id,
        targetUserId: target.id,
        membershipId: targetMembership.id,
        role: "administrator",
        expectedRoleVersion: 7,
        expectedActorRoleVersion: 1,
      }),
    ).resolves.toEqual({
      ok: true,
      value: { role: "administrator", changed: false },
    });
    await expect(
      new RemoveHouseholdMember(store).execute({
        principal: { userId: actor.id },
        householdId: house.id,
        targetUserId: actor.id,
        membershipId: actorMembership.id,
        expectedTargetRoleVersion: 1,
        expectedActorRoleVersion: 1,
      }),
    ).resolves.toEqual({ ok: false, error: "invalid-target" });
    expect(store.getMembership(targetMembership.id)?.roleVersion).toBe(8);
  });

  it("does not count an inactive local account as a surviving administrator", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const inactiveAdmin = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
    });
    const inactiveAdminMembership = membership(scenario, {
      householdId: house.id,
      userId: inactiveAdmin.id,
      role: "administrator",
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);
    store.seedMembership(inactiveAdminMembership, false);

    await expect(
      new LeaveHousehold(store, () => scenario.clock.now()).execute({
        principal: { userId: actor.id },
        householdId: house.id,
        membershipId: actorMembership.id,
        expectedRoleVersion: 1,
      }),
    ).resolves.toEqual({ ok: false, error: "last-active-administrator" });
    expect(store.getMembership(actorMembership.id)?.active).toBe(true);
  });

  it("rolls back a persistence operation when the application decision does not commit", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const target = scenario.applicationUser().build();
    const house = scenario.household();
    const actorMembership = membership(scenario, {
      householdId: house.id,
      userId: actor.id,
      role: "administrator",
      selected: true,
    });
    const targetMembership = membership(scenario, {
      householdId: house.id,
      userId: target.id,
      role: "member",
    });
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(house);
    store.seedMembership(actorMembership);
    store.seedMembership(targetMembership);
    const changed = targetMembership.changeRole("administrator");
    if (!changed.ok) throw new Error("Expected valid target role transition");

    await expect(
      store.run(async ({ commands }) => {
        expect(
          await commands.persistRole({
            actorUserId: actor.id,
            expectedActorRoleVersion: actorMembership.roleVersion,
            membership: changed.value.membership,
            expectedRoleVersion: targetMembership.roleVersion,
          }),
        ).toBe(true);
        return { kind: "rollback", value: "rolled back" };
      }),
    ).resolves.toBe("rolled back");
    expect(store.getMembership(targetMembership.id)?.role).toBe("member");
    expect(store.getMembership(targetMembership.id)?.roleVersion).toBe(1);
  });
});
