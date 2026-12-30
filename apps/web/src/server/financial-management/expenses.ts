import "server-only";
import {
  GetSharedExpense,
  ListSharedExpenses,
  PreviewSharedExpense,
  RecordSharedExpense,
  type ExpensePreview,
  type ExpenseRegistrationRequest,
} from "@home-os/core/financial-management";
import { ListMyHouseholdMembers } from "@home-os/core/household";
import { Period, Uuid } from "@home-os/kernel";
import { PostgresExpenseRepository } from "@home-os/persistence-postgres/financial-management";
import { PostgresHouseholdAgreementRepository } from "@home-os/persistence-postgres/agreements";
import { PostgresHouseholdRepository } from "@home-os/persistence-postgres/household";
import { createExpenseCommandUnitOfWork } from "@home-os/persistence-postgres/financial-management";
import { withHouseholdOperationPrincipal } from "../household/access";

export async function previewSharedExpense(input: ExpenseRegistrationRequest) {
  return withHouseholdOperationPrincipal((principal, database) =>
    new PreviewSharedExpense(createExpenseCommandUnitOfWork(database)).execute({
      principal,
      ...input,
    }),
  );
}

export async function recordSharedExpense(
  input: ExpenseRegistrationRequest,
  reviewed: ExpensePreview,
) {
  return withHouseholdOperationPrincipal((principal, database) =>
    new RecordSharedExpense(createExpenseCommandUnitOfWork(database)).execute({
      principal,
      ...input,
      reviewed,
    }),
  );
}

export type ExpenseCardView = {
  id: string;
  occurredOn: string;
  description: string;
  category: string;
  amount: string;
  allocationKind: string;
  agreementVersionId: string | null;
  allocations: Array<{
    membershipId: string;
    amount: string;
    weightBasisPoints: number | null;
  }>;
};
export type ExpenseListPage =
  | { status: "available"; month: string; expenses: ExpenseCardView[] }
  | {
      status:
        | "onboarding"
        | "selection-unavailable"
        | "denied"
        | "unavailable"
        | "unauthenticated"
        | "forbidden";
    };

function currentMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}`;
}
function monthPeriod(key: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) throw new TypeError("Invalid financial month");
  return Period.month(Number(match[1]), Number(match[2]));
}
function view(
  expense: import("@home-os/core/financial-management").Expense,
): ExpenseCardView {
  return {
    id: expense.id.toString(),
    occurredOn: expense.occurredOn.toString(),
    description: expense.description,
    category: expense.category,
    amount: expense.amount.toFixed(2),
    allocationKind: expense.allocationKind,
    agreementVersionId: expense.agreementVersionId?.toString() ?? null,
    allocations: expense.allocations.map((item) => ({
      membershipId: item.membershipId.toString(),
      amount: item.amount.toFixed(2),
      weightBasisPoints: item.weightBasisPoints,
    })),
  };
}

export async function loadExpenseList(
  month = currentMonth(),
): Promise<ExpenseListPage> {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new ListSharedExpenses(new PostgresExpenseRepository(database)).execute({
      principal,
      period: monthPeriod(month),
    }),
  );
  if (result.status !== "authorized") return { status: result.status };
  if (result.value.status !== "available")
    return {
      status: result.value.status === "not-member" ? "onboarding" : "denied",
    };
  return {
    status: "available",
    month,
    expenses: result.value.expenses.map(view),
  };
}

export async function loadExpenseDetail(expenseId: string) {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new GetSharedExpense(new PostgresExpenseRepository(database)).execute({
      principal,
      expenseId: new Uuid(expenseId),
    }),
  );
  if (result.status !== "authorized") return { status: result.status } as const;
  if (result.value.status !== "available")
    return { status: "not-found" } as const;
  const expense = result.value.expenses[0];
  if (!expense) return { status: "not-found" } as const;
  return { status: "available" as const, expense: view(expense) };
}

export type ExpenseRegistrationContext =
  | {
      status: "available";
      householdId: string;
      members: Array<{
        membershipId: string;
        label: string;
        currentUser: boolean;
      }>;
      agreementBlocked: boolean;
      versions: Array<{
        id: string;
        sequence: number;
        state: string;
        effectiveFrom: string;
        effectiveUntil: string | null;
        participantMembershipIds: string[];
        participants: Array<{
          membershipId: string;
          weightBasisPoints: number;
        }>;
      }>;
    }
  | Exclude<ExpenseListPage, { status: "available" }>;

export async function loadExpenseRegistrationContext(): Promise<ExpenseRegistrationContext> {
  const result = await withHouseholdOperationPrincipal(
    async (principal, database) => {
      const directory = await new ListMyHouseholdMembers(
        new PostgresHouseholdRepository(database),
      ).execute(principal, { page: 1 });
      if (!directory.ok) return { status: "denied" as const };
      if (directory.value.status !== "selected")
        return {
          status: directory.value.status as
            | "onboarding"
            | "selection-unavailable",
        };
      const agreementRead = await new PostgresHouseholdAgreementRepository(
        database,
      ).listForSelectedHousehold(principal.userId);
      if (agreementRead.status !== "available")
        return { status: "denied" as const };
      const activeMembers = directory.value.members.filter(
        (item) => item.active,
      );
      return {
        status: "available" as const,
        householdId: directory.value.access.household.id.toString(),
        members: activeMembers.map((item, index) => ({
          membershipId: item.membership.id.toString(),
          label: item.membership.applicationUserId.equals(principal.userId)
            ? "Você"
            : `Pessoa ${index + 1}`,
          currentUser: item.membership.applicationUserId.equals(
            principal.userId,
          ),
        })),
        agreementBlocked: agreementRead.agreement?.blocked ?? false,
        versions: (agreementRead.agreement?.versions ?? []).flatMap(
          (version) => {
            if (
              (version.state !== "active" && version.state !== "superseded") ||
              version.effectiveFrom === null
            )
              return [];
            return [
              {
                id: version.id.toString(),
                sequence: version.sequence,
                state: version.state,
                effectiveFrom: version.effectiveFrom.toISOString(),
                effectiveUntil: version.effectiveUntil?.toISOString() ?? null,
                participantMembershipIds: version.terms.participants.map(
                  (participant) => participant.membershipId.toString(),
                ),
                participants: version.terms.participants.map((participant) => ({
                  membershipId: participant.membershipId.toString(),
                  weightBasisPoints: participant.weightBasisPoints,
                })),
              },
            ];
          },
        ),
      };
    },
  );
  if (result.status !== "authorized") return { status: result.status };
  return result.value;
}
