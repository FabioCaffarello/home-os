import type {
  HouseholdId,
  HouseholdMembershipCommandState,
  HouseholdMembershipId,
} from "@home-os/core/household";
import {
  type Household,
  HouseholdMembership,
  HouseholdMembershipId as MembershipId,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DomainTestScenario } from "../domain-test-scenario";

export type HouseholdCommandMembershipFactsAdapter = {
  load(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
    targetUserId: ApplicationUserId;
    targetMembershipId: HouseholdMembershipId;
  }): Promise<HouseholdMembershipCommandState>;
  seed(input: {
    household: Household;
    membership: HouseholdMembership;
  }): Promise<void>;
  close(): Promise<void>;
};

/** Shared exact-period reconstitution contract for command-state mappers; PostgreSQL isolation is covered by integration tests. */
export function defineHouseholdCommandMembershipFactsContract(
  adapterName: string,
  createAdapter: () => Promise<HouseholdCommandMembershipFactsAdapter>,
): void {
  describe(`${adapterName} satisfies Household command membership facts mapper contract`, () => {
    let adapter: HouseholdCommandMembershipFactsAdapter | undefined;

    beforeEach(async () => {
      adapter = await createAdapter();
    });
    afterEach(async () => {
      await adapter?.close();
    });

    it("preserves the exact requested ended membership and its closure evidence", async () => {
      const scenario = new DomainTestScenario();
      const actor = scenario.applicationUser().build();
      const target = scenario.applicationUser().build();
      const household = scenario.household("Casa contratual");
      const active = new HouseholdMembership(
        new MembershipId(scenario.uuid().toString()),
        household.id,
        target.id,
        "administrator",
        7,
        false,
        scenario.clock.now(),
      );
      scenario.clock.advanceBy(1_000);
      const endedResult = active.end({
        endedAt: scenario.clock.now(),
        endedByUserId: actor.id,
        reason: "admin-removed",
      });
      if (!endedResult.ok) throw new Error("Expected valid ended fixture");
      if (!adapter)
        throw new Error("Repository contract adapter was not created");
      await adapter.seed({ household, membership: endedResult.value });

      const state = await adapter.load({
        actorUserId: actor.id,
        householdId: household.id,
        targetUserId: target.id,
        targetMembershipId: endedResult.value.id,
      });
      const persisted = state.memberships.find(({ membership }) =>
        membership.id.equals(endedResult.value.id),
      )?.membership;
      expect(state.actorActive).toBe(true);
      expect(state.household?.id.equals(household.id)).toBe(true);
      expect(persisted?.id.equals(endedResult.value.id)).toBe(true);
      expect(persisted?.applicationUserId.equals(target.id)).toBe(true);
      expect(persisted?.roleVersion).toBe(7);
      expect(persisted?.active).toBe(false);
      expect(persisted?.endedByUserId?.equals(actor.id)).toBe(true);
      expect(persisted?.endReason).toBe("admin-removed");
    });
  });
}
