import type { HouseholdCommandRepositories } from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { TransactionDecision } from "@home-os/kernel";
import type {
  HouseholdCommandWriteAdapter,
  HouseholdCommandWriteFixture,
} from "./household-command-write.contract";
import { InMemoryHouseholdCommandStore } from "./in-memory-household-command-store";

export function inMemoryHouseholdCommandWriteAdapter(): HouseholdCommandWriteAdapter {
  const store = new InMemoryHouseholdCommandStore();
  return {
    async seed(fixture: HouseholdCommandWriteFixture) {
      store.seedAccount(fixture.actorUserId);
      store.seedAccount(fixture.targetUserId);
      store.seedHousehold(fixture.household);
      store.seedHousehold(fixture.secondHousehold);
      store.seedMembership(fixture.actorMembership);
      store.seedMembership(fixture.secondMembership);
      store.seedMembership(fixture.targetMembership);
    },
    run<Value>(
      operation: (
        repositories: HouseholdCommandRepositories,
      ) => Promise<TransactionDecision<Value>>,
    ) {
      return store.run(operation);
    },
    async household(id) {
      return store.getHousehold(id) ?? null;
    },
    async membership(id) {
      return store.getMembership(id) ?? null;
    },
    async selectedMemberships(userId: ApplicationUserId) {
      return store
        .getMembershipsForUser(userId)
        .filter((membership) => membership.active && membership.selected);
    },
    async close() {},
  };
}
