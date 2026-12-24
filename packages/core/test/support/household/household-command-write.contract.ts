import type {
  Household,
  HouseholdCommandRepositories,
  HouseholdMembership,
} from "@home-os/core/household";
import {
  HouseholdMembershipId,
  HouseholdName,
  HouseholdMembership as Membership,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { TransactionDecision } from "@home-os/kernel";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DomainTestScenario } from "../domain-test-scenario";

export type HouseholdCommandWriteFixture = {
  actorUserId: ApplicationUserId;
  targetUserId: ApplicationUserId;
  household: Household;
  secondHousehold: Household;
  actorMembership: HouseholdMembership;
  secondMembership: HouseholdMembership;
  targetMembership: HouseholdMembership;
};

export type HouseholdCommandWriteAdapter = {
  seed(fixture: HouseholdCommandWriteFixture): Promise<void>;
  run<Value>(
    operation: (
      repositories: HouseholdCommandRepositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value>;
  household(id: Household["id"]): Promise<Household | null>;
  membership(
    id: HouseholdMembership["id"],
  ): Promise<HouseholdMembership | null>;
  selectedMemberships(
    userId: ApplicationUserId,
  ): Promise<HouseholdMembership[]>;
  close(): Promise<void>;
};

function fixture(scenario: DomainTestScenario): HouseholdCommandWriteFixture {
  const actorUserId = scenario.applicationUser().build().id;
  const targetUserId = scenario.applicationUser().build().id;
  const household = scenario.household("Casa original");
  const secondHousehold = scenario.household("Casa secundária");
  const actorMembership = new Membership(
    new HouseholdMembershipId(scenario.uuid().toString()),
    household.id,
    actorUserId,
    "administrator",
    3,
    true,
    scenario.clock.now(),
  );
  const secondMembership = new Membership(
    new HouseholdMembershipId(scenario.uuid().toString()),
    secondHousehold.id,
    actorUserId,
    "member",
    2,
    false,
    scenario.clock.now(),
  );
  const targetMembership = new Membership(
    new HouseholdMembershipId(scenario.uuid().toString()),
    household.id,
    targetUserId,
    "member",
    5,
    true,
    scenario.clock.now(),
  );
  return {
    actorUserId,
    targetUserId,
    household,
    secondHousehold,
    actorMembership,
    secondMembership,
    targetMembership,
  };
}

function name(value: string): HouseholdName {
  const parsed = HouseholdName.parse(value);
  if (!parsed.ok) throw new Error("Expected a valid Household name");
  return parsed.value;
}

/** Shared persistence contract; locking and database-only guarantees are tested separately. */
export function defineHouseholdCommandWriteContract(
  adapterName: string,
  createAdapter: () => Promise<HouseholdCommandWriteAdapter>,
): void {
  describe(`${adapterName} satisfies Household command write contract`, () => {
    let scenario: DomainTestScenario;
    let seeded: HouseholdCommandWriteFixture;
    let adapter: HouseholdCommandWriteAdapter | undefined;

    beforeEach(async () => {
      scenario = new DomainTestScenario();
      seeded = fixture(scenario);
      adapter = await createAdapter();
      await adapter.seed(seeded);
    });
    afterEach(async () => {
      await adapter?.close();
    });

    it("conditionally persists a profile update and rejects stale expected state", async () => {
      const result = await requiredAdapter(adapter).run(
        async ({ commands }) => {
          const facts = await commands.lockProfileState({
            actorUserId: seeded.actorUserId,
            householdId: seeded.household.id,
          });
          expect(facts.accountActive).toBe(true);
          expect(facts.household?.id.equals(seeded.household.id)).toBe(true);
          const current = facts.household;
          if (!current) throw new Error("Expected Household profile facts");
          const renamed = current.rename(name("Casa atualizada"));
          const accepted = await commands.persistHouseholdName({
            actorUserId: seeded.actorUserId,
            household: renamed,
            expectedName: seeded.household.name.value,
          });
          const stale = await commands.persistHouseholdName({
            actorUserId: seeded.actorUserId,
            household: current.rename(name("Estado obsoleto")),
            expectedName: seeded.household.name.value,
          });
          return { kind: "commit", value: { accepted, stale } };
        },
      );

      expect(result).toEqual({ accepted: true, stale: false });
      expect(
        (await requiredAdapter(adapter).household(seeded.household.id))?.name
          .value,
      ).toBe("Casa atualizada");
    });

    it("switches selection atomically and rejects a missing target", async () => {
      const result = await requiredAdapter(adapter).run(
        async ({ commands }) => {
          const facts = await commands.lockSelectionState(seeded.actorUserId);
          const selected = facts.memberships.find(
            ({ membership }) => membership.selected,
          )?.membership;
          expect(selected?.id.equals(seeded.actorMembership.id)).toBe(true);
          const accepted = await commands.persistSelection({
            applicationUserId: seeded.actorUserId,
            householdId: seeded.secondHousehold.id,
            expectedSelectedMembershipId: seeded.actorMembership.id,
          });
          const stale = await commands.persistSelection({
            applicationUserId: seeded.actorUserId,
            householdId: seeded.household.id,
            expectedSelectedMembershipId: seeded.actorMembership.id,
          });
          const missing = await commands.persistSelection({
            applicationUserId: seeded.actorUserId,
            householdId: scenario.household("Ausente").id,
            expectedSelectedMembershipId: seeded.secondMembership.id,
          });
          return { kind: "commit", value: { accepted, stale, missing } };
        },
      );

      expect(result).toEqual({ accepted: true, stale: false, missing: false });
      const selected = await requiredAdapter(adapter).selectedMemberships(
        seeded.actorUserId,
      );
      expect(selected.map(({ id }) => id.toString())).toEqual([
        seeded.secondMembership.id.toString(),
      ]);
      expect(
        (await requiredAdapter(adapter).membership(seeded.actorMembership.id))
          ?.selected,
      ).toBe(false);
    });

    it("preserves exact membership identity and role-version CAS behavior", async () => {
      const result = await requiredAdapter(adapter).run(
        async ({ commands }) => {
          const facts = await commands.lockMembershipState({
            actorUserId: seeded.actorUserId,
            householdId: seeded.household.id,
            targetUserId: seeded.targetUserId,
            targetMembershipId: seeded.targetMembership.id,
          });
          const target = facts.memberships.find(({ membership }) =>
            membership.id.equals(seeded.targetMembership.id),
          )?.membership;
          if (!target)
            throw new Error("Expected exact target membership facts");
          expect(target.id.equals(seeded.targetMembership.id)).toBe(true);
          const changed = target.changeRole("administrator");
          if (!changed.ok) throw new Error("Expected valid role transition");
          const staleActor = await commands.persistRole({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion - 1,
            membership: changed.value.membership,
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          const accepted = await commands.persistRole({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion,
            membership: changed.value.membership,
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          const stale = await commands.persistRole({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion,
            membership: seeded.targetMembership,
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          return { kind: "commit", value: { accepted, staleActor, stale } };
        },
      );

      expect(result).toEqual({
        accepted: true,
        staleActor: false,
        stale: false,
      });
      const persisted = await requiredAdapter(adapter).membership(
        seeded.targetMembership.id,
      );
      expect(persisted?.id.equals(seeded.targetMembership.id)).toBe(true);
      expect(persisted?.householdId.equals(seeded.household.id)).toBe(true);
      expect(persisted?.applicationUserId.equals(seeded.targetUserId)).toBe(
        true,
      );
      expect(persisted?.role).toBe("administrator");
      expect(persisted?.roleVersion).toBe(6);
    });

    it("persists membership closure evidence and never reopens an ended period", async () => {
      scenario.clock.advanceBy(5_000);
      const endedAt = scenario.clock.now();
      const ended = seeded.targetMembership.end({
        endedAt,
        endedByUserId: seeded.actorUserId,
        reason: "admin-removed",
      });
      if (!ended.ok) throw new Error("Expected valid membership closure");

      const result = await requiredAdapter(adapter).run(
        async ({ commands }) => {
          const accepted = await commands.persistMembershipEnd({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion,
            membership: ended.value,
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          const replay = await commands.persistMembershipEnd({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion,
            membership: ended.value,
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          return { kind: "commit", value: { accepted, replay } };
        },
      );

      expect(result).toEqual({ accepted: true, replay: false });
      const persisted = await requiredAdapter(adapter).membership(
        seeded.targetMembership.id,
      );
      expect(persisted?.active).toBe(false);
      expect(persisted?.id.equals(seeded.targetMembership.id)).toBe(true);
      expect(persisted?.endedAt?.toISOString()).toBe(endedAt.toISOString());
      expect(persisted?.endedByUserId?.equals(seeded.actorUserId)).toBe(true);
      expect(persisted?.endReason).toBe("admin-removed");
      expect(persisted?.selected).toBe(false);
    });

    it("rolls back accepted writes without leaving partial state", async () => {
      const result = await requiredAdapter(adapter).run(
        async ({ commands }) => {
          const accepted = await commands.persistHouseholdName({
            actorUserId: seeded.actorUserId,
            household: seeded.household.rename(name("Não confirmado")),
            expectedName: seeded.household.name.value,
          });
          expect(accepted).toBe(true);
          return { kind: "rollback", value: "rolled-back" };
        },
      );

      expect(result).toBe("rolled-back");
      expect(
        (await requiredAdapter(adapter).household(seeded.household.id))?.name
          .value,
      ).toBe(seeded.household.name.value);
    });

    it("rejects a persistence write for an absent membership", async () => {
      const missingMembershipId = new HouseholdMembershipId(
        scenario.uuid().toString(),
      );
      const result = await requiredAdapter(adapter).run(
        async ({ commands }) => {
          const accepted = await commands.persistRole({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion,
            membership: seeded.targetMembership,
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          const missing = await commands.persistRole({
            actorUserId: seeded.actorUserId,
            expectedActorRoleVersion: seeded.actorMembership.roleVersion,
            membership: new Membership(
              missingMembershipId,
              seeded.household.id,
              seeded.targetUserId,
              "administrator",
              seeded.targetMembership.roleVersion + 1,
              false,
              seeded.targetMembership.createdAt,
            ),
            expectedRoleVersion: seeded.targetMembership.roleVersion,
          });
          return { kind: "rollback", value: { accepted, missing } };
        },
      );

      expect(result).toEqual({ accepted: true, missing: false });
      expect(
        await requiredAdapter(adapter).membership(missingMembershipId),
      ).toBeNull();
      expect(
        (await requiredAdapter(adapter).membership(seeded.targetMembership.id))
          ?.roleVersion,
      ).toBe(seeded.targetMembership.roleVersion);
    });
  });
}

function requiredAdapter(
  adapter: HouseholdCommandWriteAdapter | undefined,
): HouseholdCommandWriteAdapter {
  if (!adapter) throw new Error("Repository contract adapter was not created");
  return adapter;
}
