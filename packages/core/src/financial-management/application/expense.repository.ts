import type { HouseholdAgreementRepository } from "@home-os/core/agreements";
import type { HouseholdId, HouseholdMembership } from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { Period, Uuid } from "@home-os/kernel";
import type { Expense } from "../domain/expense";
import type { ExpenseId } from "../domain/expense-id";

export type ExpenseRegistrationMembership = {
  membership: HouseholdMembership | null;
  accountActive: boolean;
};

export type ExpenseRegistrationFacts = {
  accountActive: boolean;
  householdExists: boolean;
  selectedMembershipId: string | null;
  memberships: ReadonlyMap<string, ExpenseRegistrationMembership>;
  replay: Expense | null;
};

/** Transaction-bound facts and narrow persistence for one expense declaration. */
export interface ExpenseCommandRepository {
  lockForRegistration(input: {
    actorId: ApplicationUserId;
    householdId: HouseholdId;
    requestId: Uuid;
    participantIds: readonly Uuid[];
  }): Promise<ExpenseRegistrationFacts>;

  persist(input: {
    actorId: ApplicationUserId;
    requestId: Uuid;
    expense: Expense;
    occurrenceStart: Date;
    occurrenceEnd: Date;
  }): Promise<boolean>;
}

export type ExpenseCommandRepositories = {
  expenses: ExpenseCommandRepository;
  agreements: HouseholdAgreementRepository;
};

export type ExpenseQueryResult =
  | {
      status: "available";
      householdId: HouseholdId;
      expenses: readonly Expense[];
    }
  | { status: "not-member" | "not-authorized" | "selection-unavailable" };

export interface ExpenseQueryRepository {
  listForSelectedHousehold(input: {
    actorId: ApplicationUserId;
    period: Period;
  }): Promise<ExpenseQueryResult>;

  findVisibleForSelectedHousehold(input: {
    actorId: ApplicationUserId;
    expenseId: ExpenseId;
  }): Promise<ExpenseQueryResult | { status: "not-found" }>;
}

export type ExpenseCommandUnitOfWork =
  import("@home-os/kernel").UnitOfWork<ExpenseCommandRepositories>;
