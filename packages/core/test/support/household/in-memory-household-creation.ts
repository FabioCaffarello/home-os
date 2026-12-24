import type {
  HouseholdCreationRepositories,
  HouseholdCreationRepository,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { TransactionDecision, UnitOfWork } from "@home-os/kernel";
import type { Household } from "../../../src/household/domain/household";
import type { HouseholdMembership } from "../../../src/household/domain/household-membership";

type AccountState = {
  active: boolean;
  memberships: HouseholdMembership[];
  claim: { household: Household; requestKey: string } | null;
};

/** Test-only store for the accepted Household creation contract. */
export class InMemoryHouseholdCreationStore
  implements UnitOfWork<HouseholdCreationRepositories>
{
  private accounts = new Map<string, AccountState>();
  private active = false;

  seedAccount(applicationUserId: ApplicationUserId, active = true): void {
    this.accounts.set(applicationUserId.toString(), {
      active,
      memberships: [],
      claim: null,
    });
  }

  addMembership(membership: HouseholdMembership): void {
    const key = membership.applicationUserId.toString();
    const account = this.accounts.get(key);
    if (!account) throw new Error("Seed the account before its membership");
    account.memberships.push(membership);
  }

  async run<Value>(
    operation: (
      repositories: HouseholdCreationRepositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value> {
    if (this.active)
      throw new Error("Nested test transactions are unsupported");
    this.active = true;
    const working = new Map(
      [...this.accounts].map(([id, state]) => [id, cloneState(state)]),
    );
    const households: HouseholdCreationRepository = {
      async lockAndLoadCreationState(applicationUserId) {
        const state = working.get(applicationUserId.toString());
        if (!state)
          return {
            accountActive: false,
            hasMembership: false,
            onboardingClaim: null,
          };
        const claim = state.claim;
        return {
          accountActive: state.active,
          hasMembership: state.memberships.length > 0,
          onboardingClaim: claim
            ? {
                household: claim.household,
                requestKey: claim.requestKey,
                hasHistoricalMembership: state.memberships.some((membership) =>
                  membership.householdId.equals(claim.household.id),
                ),
              }
            : null,
        };
      },
      async insertAcceptedCreation(input) {
        const state = working.get(
          input.initialMembership.applicationUserId.toString(),
        );
        if (!state?.active)
          throw new Error("Accepted creation requires an active account");
        if (state.claim || state.memberships.length > 0)
          throw new Error("Accepted creation requires an eligible account");
        state.memberships.push(input.initialMembership);
        state.claim = {
          household: input.household,
          requestKey: input.requestKey,
        };
      },
    };
    try {
      const decision = await operation({ households });
      if (decision.kind === "commit") this.accounts = working;
      return decision.value;
    } finally {
      this.active = false;
    }
  }
}

function cloneState(state: AccountState): AccountState {
  return {
    active: state.active,
    memberships: [...state.memberships],
    claim: state.claim ? { ...state.claim } : null,
  };
}
