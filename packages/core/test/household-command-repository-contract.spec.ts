import { defineHouseholdCommandMembershipFactsContract } from "./support/household/household-command-repository.contract";
import { InMemoryHouseholdCommandStore } from "./support/household/in-memory-household-command-store";

defineHouseholdCommandMembershipFactsContract("in-memory adapter", async () => {
  const store = new InMemoryHouseholdCommandStore();
  return {
    async seed({ household, membership }) {
      store.seedHousehold(household);
      store.seedMembership(membership);
    },
    async load(input) {
      store.seedAccount(input.actorUserId, true);
      return store.run(async ({ commands }) => ({
        kind: "commit",
        value: await commands.lockMembershipState(input),
      }));
    },
    async close() {},
  };
});
