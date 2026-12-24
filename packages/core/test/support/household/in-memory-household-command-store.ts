import type {
  HouseholdCommandRepositories,
  HouseholdCommandRepository,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { TransactionDecision, UnitOfWork } from "@home-os/kernel";
import type { Household } from "../../../src/household/domain/household";
import type { HouseholdId } from "../../../src/household/domain/household-id";
import type { HouseholdMembership } from "../../../src/household/domain/household-membership";

type State = {
  households: Map<string, Household>;
  accounts: Map<string, boolean>;
  memberships: Map<string, HouseholdMembership>;
};

/** Snapshot transaction store for the real Household mutation use cases. */
export class InMemoryHouseholdCommandStore
  implements UnitOfWork<HouseholdCommandRepositories>
{
  private state: State = {
    households: new Map(),
    accounts: new Map(),
    memberships: new Map(),
  };
  private active = false;

  seedAccount(userId: ApplicationUserId, active = true): void {
    this.state.accounts.set(userId.toString(), active);
  }
  seedHousehold(household: Household): void {
    this.state.households.set(household.id.toString(), household);
  }
  seedMembership(membership: HouseholdMembership, accountActive = true): void {
    this.state.memberships.set(membership.id.toString(), membership);
    this.state.accounts.set(
      membership.applicationUserId.toString(),
      accountActive,
    );
  }
  setAccountActive(userId: ApplicationUserId, active: boolean): void {
    this.state.accounts.set(userId.toString(), active);
  }
  getHousehold(id: HouseholdId): Household | undefined {
    return this.state.households.get(id.toString());
  }
  getMembership(
    id: HouseholdMembership["id"],
  ): HouseholdMembership | undefined {
    return this.state.memberships.get(id.toString());
  }
  getMembershipsForUser(userId: ApplicationUserId): HouseholdMembership[] {
    return [...this.state.memberships.values()].filter((membership) =>
      membership.applicationUserId.equals(userId),
    );
  }

  async run<Value>(
    operation: (
      repositories: HouseholdCommandRepositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value> {
    if (this.active)
      throw new Error("Nested test transactions are unsupported");
    this.active = true;
    const working = clone(this.state);
    const membershipsForHousehold = (householdId: HouseholdId) =>
      [...working.memberships.values()]
        .filter((membership) => membership.householdId.equals(householdId))
        .map((membership) => ({
          membership,
          accountActive:
            working.accounts.get(membership.applicationUserId.toString()) ??
            false,
        }));
    const commands: HouseholdCommandRepository = {
      async lockProfileState({ actorUserId, householdId }) {
        const active = working.accounts.get(actorUserId.toString()) === true;
        return {
          accountActive: active,
          household: active
            ? (working.households.get(householdId.toString()) ?? null)
            : null,
          memberships: active
            ? membershipsForHousehold(householdId).filter(
                ({ membership }) =>
                  membership.active &&
                  membership.applicationUserId.equals(actorUserId),
              )
            : [],
        };
      },
      async lockSelectionState(applicationUserId) {
        const accountActive =
          working.accounts.get(applicationUserId.toString()) === true;
        return {
          accountActive,
          memberships: accountActive
            ? [...working.memberships.values()]
                .filter(
                  (membership) =>
                    membership.applicationUserId.equals(applicationUserId) &&
                    membership.active,
                )
                .map((membership) => {
                  const household = working.households.get(
                    membership.householdId.toString(),
                  );
                  if (!household)
                    throw new Error("Seeded membership has no Household");
                  return { household, membership };
                })
            : [],
        };
      },
      async lockMembershipState({
        actorUserId,
        householdId,
        targetMembershipId,
      }) {
        const actorActive =
          working.accounts.get(actorUserId.toString()) === true;
        return {
          actorActive,
          household: actorActive
            ? (working.households.get(householdId.toString()) ?? null)
            : null,
          memberships: actorActive
            ? membershipsForHousehold(householdId).filter(
                ({ membership }) =>
                  (membership.active &&
                    (membership.role === "administrator" ||
                      membership.applicationUserId.equals(actorUserId))) ||
                  membership.id.equals(targetMembershipId),
              )
            : [],
        };
      },
      async persistHouseholdName({ actorUserId, household, expectedName }) {
        const current = working.households.get(household.id.toString());
        const authorized = membershipsForHousehold(household.id).some(
          ({ membership }) =>
            membership.applicationUserId.equals(actorUserId) &&
            membership.active &&
            membership.role === "administrator" &&
            membership.selected,
        );
        if (
          working.accounts.get(actorUserId.toString()) !== true ||
          !current ||
          current.name.value !== expectedName ||
          !authorized
        )
          return false;
        working.households.set(household.id.toString(), household);
        return true;
      },
      async persistSelection({
        applicationUserId,
        householdId,
        expectedSelectedMembershipId,
      }) {
        if (working.accounts.get(applicationUserId.toString()) !== true)
          return false;
        const selected = [...working.memberships.values()].filter(
          (membership) =>
            membership.applicationUserId.equals(applicationUserId) &&
            membership.active &&
            membership.selected,
        );
        if (
          selected.length > 1 ||
          (selected[0]?.id.toString() ?? null) !==
            (expectedSelectedMembershipId?.toString() ?? null)
        )
          return false;
        const target = [...working.memberships.values()].find(
          (membership) =>
            membership.applicationUserId.equals(applicationUserId) &&
            membership.householdId.equals(householdId) &&
            membership.active,
        );
        if (!target) return false;
        for (const membership of [...working.memberships.values()]) {
          if (
            !membership.applicationUserId.equals(applicationUserId) ||
            !membership.active
          )
            continue;
          const selection = membership.setSelected(
            membership.id.equals(target.id),
          );
          if (selection.ok)
            working.memberships.set(membership.id.toString(), selection.value);
        }
        return true;
      },
      async persistRole({
        actorUserId,
        expectedActorRoleVersion,
        membership,
        expectedRoleVersion,
      }) {
        const actor = membershipsForHousehold(membership.householdId).find(
          ({ membership: candidate }) =>
            candidate.applicationUserId.equals(actorUserId),
        )?.membership;
        const current = working.memberships.get(membership.id.toString());
        if (
          !actor?.active ||
          actor.role !== "administrator" ||
          !actor.selected ||
          actor.roleVersion !== expectedActorRoleVersion ||
          !current?.active ||
          working.accounts.get(current.applicationUserId.toString()) !== true ||
          current.roleVersion !== expectedRoleVersion ||
          !current.applicationUserId.equals(membership.applicationUserId) ||
          !current.householdId.equals(membership.householdId)
        )
          return false;
        working.memberships.set(membership.id.toString(), membership);
        return true;
      },
      async persistMembershipEnd({
        actorUserId,
        expectedActorRoleVersion,
        membership,
        expectedRoleVersion,
      }) {
        const actor = membershipsForHousehold(membership.householdId).find(
          ({ membership: candidate }) =>
            candidate.applicationUserId.equals(actorUserId),
        )?.membership;
        const current = working.memberships.get(membership.id.toString());
        if (
          !actor?.active ||
          !actor.selected ||
          actor.roleVersion !== expectedActorRoleVersion ||
          (membership.endReason === "admin-removed" &&
            actor.role !== "administrator") ||
          (membership.endReason === "voluntary-exit" &&
            !actor.applicationUserId.equals(membership.applicationUserId)) ||
          !current?.active ||
          current.roleVersion !== expectedRoleVersion ||
          !current.applicationUserId.equals(membership.applicationUserId) ||
          !current.householdId.equals(membership.householdId)
        )
          return false;
        working.memberships.set(membership.id.toString(), membership);
        return true;
      },
    };
    try {
      const decision = await operation({ commands });
      if (decision.kind === "commit") this.state = working;
      return decision.value;
    } finally {
      this.active = false;
    }
  }
}

function clone(state: State): State {
  return {
    households: new Map(state.households),
    accounts: new Map(state.accounts),
    memberships: new Map(state.memberships),
  };
}
