import type { HouseholdAgreementRepository } from "@home-os/core/agreements";
import type {
  ExpenseCommandRepositories,
  ExpenseCommandRepository,
  ExpenseRegistrationMembership,
} from "@home-os/core/financial-management";
import type { HouseholdId, HouseholdMembership } from "@home-os/core/household";
import type { TransactionDecision, UnitOfWork } from "@home-os/kernel";
import type { Expense } from "../../../src/financial-management/domain/expense";
import type { ExpenseId } from "../../../src/financial-management/domain/expense-id";

type StoreState = {
  householdIds: Set<string>;
  accounts: Map<string, boolean>;
  memberships: Map<string, HouseholdMembership>;
  expenses: Map<string, Expense>;
  requestIds: Map<string, ExpenseId>;
};

/** Test-only transaction snapshot. Domain policies remain in the Core use cases. */
export class InMemoryExpenseCommandStore
  implements UnitOfWork<ExpenseCommandRepositories>
{
  private state: StoreState = {
    householdIds: new Set(),
    accounts: new Map(),
    memberships: new Map(),
    expenses: new Map(),
    requestIds: new Map(),
  };
  private agreementResult: Awaited<
    ReturnType<HouseholdAgreementRepository["listForSelectedHousehold"]>
  > = {
    status: "selection-unavailable",
  };
  private failNextPersistence = false;

  seedHousehold(householdId: HouseholdId): void {
    this.state.householdIds.add(householdId.toString());
  }

  seedMembership(membership: HouseholdMembership, accountActive = true): void {
    this.seedHousehold(membership.householdId);
    this.state.memberships.set(membership.id.toString(), membership);
    this.state.accounts.set(
      membership.applicationUserId.toString(),
      accountActive,
    );
  }

  setAgreementResult(
    result: Awaited<
      ReturnType<HouseholdAgreementRepository["listForSelectedHousehold"]>
    >,
  ): void {
    this.agreementResult = result;
  }

  failNextWrite(): void {
    this.failNextPersistence = true;
  }

  persisted(): readonly Expense[] {
    return [...this.state.expenses.values()];
  }

  async run<Value>(
    operation: (
      repositories: ExpenseCommandRepositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value> {
    const working: StoreState = {
      householdIds: new Set(this.state.householdIds),
      accounts: new Map(this.state.accounts),
      memberships: new Map(this.state.memberships),
      expenses: new Map(this.state.expenses),
      requestIds: new Map(this.state.requestIds),
    };
    const expenses: ExpenseCommandRepository = {
      lockForRegistration: async ({
        actorId,
        householdId,
        requestId,
        participantIds,
      }) => {
        const selected = [...working.memberships.values()].find(
          (membership) =>
            membership.applicationUserId.equals(actorId) &&
            membership.householdId.equals(householdId) &&
            membership.selected &&
            membership.active,
        );
        const wanted = new Set(participantIds.map(String));
        if (selected) wanted.add(selected.id.toString());
        const memberships = new Map<string, ExpenseRegistrationMembership>();
        for (const id of wanted) {
          const membership = working.memberships.get(id);
          if (membership?.householdId.equals(householdId))
            memberships.set(id, {
              membership,
              accountActive:
                working.accounts.get(
                  membership.applicationUserId.toString(),
                ) === true,
            });
        }
        const replay = selected
          ? (() => {
              const id = working.requestIds.get(
                `${householdId}:${selected.id}:${requestId}`,
              );
              return id ? (working.expenses.get(id.toString()) ?? null) : null;
            })()
          : null;
        return {
          accountActive: working.accounts.get(actorId.toString()) === true,
          householdExists: working.householdIds.has(householdId.toString()),
          selectedMembershipId: selected?.id.toString() ?? null,
          memberships,
          replay,
        };
      },
      persist: async ({ actorId, requestId, expense }) => {
        const selected = [...working.memberships.values()].find(
          (membership) =>
            membership.applicationUserId.equals(actorId) &&
            membership.householdId.equals(expense.householdId) &&
            membership.selected &&
            membership.active,
        );
        if (!selected || !expense.authorMembershipId.equals(selected.id))
          return false;
        const key = `${expense.householdId}:${selected.id}:${requestId}`;
        if (working.requestIds.has(key)) return false;
        if (this.failNextPersistence) {
          this.failNextPersistence = false;
          return false;
        }
        working.expenses.set(expense.id.toString(), expense);
        working.requestIds.set(key, expense.id);
        return true;
      },
    };
    const decision = await operation({
      expenses,
      agreements: {
        listForSelectedHousehold: async (actorId) => {
          const agreementResult = this.agreementResult;
          if (agreementResult.status === "available") {
            const authorized = [...working.memberships.values()].some(
              (membership) =>
                membership.applicationUserId.equals(actorId) &&
                membership.selected &&
                membership.active &&
                membership.householdId.equals(agreementResult.householdId),
            );
            if (!authorized) return { status: "not-authorized" };
          }
          return agreementResult;
        },
      },
    });
    if (decision.kind === "commit") this.state = working;
    return decision.value;
  }
}
