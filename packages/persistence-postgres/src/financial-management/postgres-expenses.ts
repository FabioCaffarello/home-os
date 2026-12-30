import { AgreementId, AgreementVersionId } from "@home-os/core/agreements";
import {
  CivilDate,
  Expense,
  ExpenseId,
  isExpenseCategory,
  type ExpenseCommandRepository,
  type ExpenseQueryRepository,
  type ExpenseRegistrationFacts,
} from "@home-os/core/financial-management";
import {
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  isHouseholdRole,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { Money, type Period } from "@home-os/kernel";
import type { PostgresQueryExecutor } from "@home-os/database";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Expected persisted object");
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string" || value.length === 0)
    throw new TypeError("Expected persisted text");
  return value;
}
function integer(value: unknown, nullable = false): number | null {
  if (value === null && nullable) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    throw new TypeError("Expected persisted integer");
  return value;
}
function requiredInteger(value: unknown): number {
  const parsed = integer(value);
  if (parsed === null) throw new TypeError("Expected persisted integer");
  return parsed;
}
function instant(value: unknown): Date {
  if (typeof value !== "string" && !(value instanceof Date))
    throw new TypeError("Expected persisted instant");
  const result = new Date(value);
  if (!Number.isFinite(result.getTime()))
    throw new TypeError("Invalid persisted instant");
  return result;
}
function membership(value: unknown): HouseholdMembership {
  const row = object(value);
  if (!isHouseholdRole(row.role) || typeof row.selected !== "boolean")
    throw new TypeError("Persisted membership state is invalid");
  const endedAt = row.endedAt === null ? null : instant(row.endedAt);
  const endReason = row.endReason;
  if (
    endReason !== null &&
    endReason !== "admin-removed" &&
    endReason !== "voluntary-exit"
  )
    throw new TypeError("Persisted membership end reason is invalid");
  return HouseholdMembership.reconstitute({
    id: new HouseholdMembershipId(string(row.id)),
    householdId: new HouseholdId(string(row.householdId)),
    applicationUserId: new ApplicationUserId(string(row.applicationUserId)),
    role: row.role,
    roleVersion: requiredInteger(row.roleVersion),
    selected: row.selected,
    createdAt: instant(row.createdAt),
    endedAt,
    endedByUserId:
      row.endedByUserId === null
        ? null
        : new ApplicationUserId(string(row.endedByUserId)),
    endReason,
  });
}
function expense(value: unknown): Expense {
  try {
    const row = object(value);
    if (!isExpenseCategory(row.category) || !Array.isArray(row.allocations))
      throw new TypeError(
        "Persisted expense category or allocations are invalid",
      );
    if (row.currency !== "BRL")
      throw new TypeError("Persisted expense currency is invalid");
    const allocations = row.allocations.map((raw) => {
      const item = object(raw);
      return {
        membershipId: new HouseholdMembershipId(string(item.membershipId)),
        weightBasisPoints: integer(item.weightBasisPoints, true),
        amount: Money.of(string(item.amount), "BRL"),
      };
    });
    return Expense.reconstitute({
      id: new ExpenseId(string(row.id)),
      householdId: new HouseholdId(string(row.householdId)),
      amount: Money.of(string(row.amount), "BRL"),
      description: string(row.description),
      category: row.category,
      occurredOn: CivilDate.parse(string(row.occurredOn)),
      timeZone: row.timeZone,
      registeredAt: instant(row.registeredAt),
      authorMembershipId: new HouseholdMembershipId(
        string(row.authorMembershipId),
      ),
      payerMembershipId: new HouseholdMembershipId(
        string(row.payerMembershipId),
      ),
      allocationKind: row.allocationKind,
      agreementId:
        row.agreementId === null
          ? null
          : new AgreementId(string(row.agreementId)),
      agreementVersionId:
        row.agreementVersionId === null
          ? null
          : new AgreementVersionId(string(row.agreementVersionId)),
      allocationTerms: allocations.map(
        ({ membershipId, weightBasisPoints }) => ({
          membershipId,
          weightBasisPoints,
        }),
      ),
      allocations,
    });
  } catch (cause) {
    throw new PersistedStateError("HouseholdExpense", { cause });
  }
}
function commandFacts(value: unknown): ExpenseRegistrationFacts {
  try {
    const row = object(value);
    if (
      typeof row.accountActive !== "boolean" ||
      typeof row.householdExists !== "boolean" ||
      !Array.isArray(row.memberships)
    )
      throw new TypeError("Persisted expense command facts are incomplete");
    const memberships = new Map<
      string,
      ExpenseRegistrationFacts["memberships"] extends ReadonlyMap<
        string,
        infer V
      >
        ? V
        : never
    >();
    for (const raw of row.memberships) {
      const item = object(raw);
      if (typeof item.accountActive !== "boolean")
        throw new TypeError("Persisted account fact is invalid");
      if (item.membership !== null) {
        const member = membership(item.membership);
        memberships.set(member.id.toString(), {
          membership: member,
          accountActive: item.accountActive,
        });
      }
    }
    return {
      accountActive: row.accountActive,
      householdExists: row.householdExists,
      selectedMembershipId:
        row.selectedMembershipId === null
          ? null
          : string(row.selectedMembershipId),
      memberships,
      replay: row.replay === null ? null : expense(row.replay),
    };
  } catch (cause) {
    throw new PersistedStateError("HouseholdExpenseCommandFacts", { cause });
  }
}
function periodBounds(period: Period): { from: string; until: string } {
  if (period.kind === "SPOT") return { from: period.key, until: period.key };
  if (period.kind === "TTM") {
    const end = period.endDate();
    return {
      from: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1))
        .toISOString()
        .slice(0, 10),
      until: end.toISOString().slice(0, 10),
    };
  }
  let year: number;
  let month: number;
  let monthCount: number;
  if (period.kind === "FY") {
    year = Number(period.key);
    month = 1;
    monthCount = 12;
  } else if (period.kind === "Q") {
    const match = /^(\d{4})-Q([1-4])$/.exec(period.key);
    if (!match) throw new TypeError("Invalid quarter period key");
    year = Number(match[1]);
    month = (Number(match[2]) - 1) * 3 + 1;
    monthCount = 3;
  } else {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period.key);
    if (!match) throw new TypeError("Invalid month period key");
    year = Number(match[1]);
    month = Number(match[2]);
    monthCount = 1;
  }
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const until = new Date(Date.UTC(year, month - 1 + monthCount, 0))
    .toISOString()
    .slice(0, 10);
  return { from, until };
}
function queryResult(
  value: unknown,
): Awaited<ReturnType<ExpenseQueryRepository["listForSelectedHousehold"]>> {
  try {
    const row = object(value);
    if (row.status === "not-member") return { status: "not-member" };
    if (row.status === "not-authorized") return { status: "not-authorized" };
    if (row.status === "selection-unavailable")
      return { status: "selection-unavailable" };
    if (row.status !== "available" || !Array.isArray(row.expenses))
      throw new TypeError("Persisted expense query result is invalid");
    return {
      status: "available",
      householdId: new HouseholdId(string(row.householdId)),
      expenses: row.expenses.map(expense),
    };
  } catch (cause) {
    if (cause instanceof PersistedStateError) throw cause;
    throw new PersistedStateError("HouseholdExpenseQuery", { cause });
  }
}

export class PostgresExpenseRepository
  implements ExpenseCommandRepository, ExpenseQueryRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async lockForRegistration(
    input: Parameters<ExpenseCommandRepository["lockForRegistration"]>[0],
  ) {
    const result = await this.database.execute(sql`
      select public.lock_household_expense_registration_from_core(
        ${input.actorId.toString()}::uuid, ${input.householdId.toString()}::uuid,
        ${input.requestId.toString()}::uuid,
        (SELECT coalesce(array_agg(entry.value::uuid), ARRAY[]::uuid[])
           FROM jsonb_array_elements_text(${JSON.stringify(input.participantIds.map(String))}::jsonb) AS entry(value))
      ) as facts
    `);
    return commandFacts(result.rows[0]?.facts);
  }

  async persist(
    input: Parameters<ExpenseCommandRepository["persist"]>[0],
  ): Promise<boolean> {
    const snapshot = {
      expenseId: input.expense.id.toString(),
      householdId: input.expense.householdId.toString(),
      amount: input.expense.amount.toFixed(2),
      description: input.expense.description,
      category: input.expense.category,
      occurredOn: input.expense.occurredOn.toString(),
      timeZone: "America/Sao_Paulo",
      registeredAt: input.expense.registeredAt.toISOString(),
      authorMembershipId: input.expense.authorMembershipId.toString(),
      payerMembershipId: input.expense.payerMembershipId.toString(),
      allocationKind: input.expense.allocationKind,
      agreementId: input.expense.agreementId?.toString() ?? null,
      agreementVersionId: input.expense.agreementVersionId?.toString() ?? null,
      allocations: input.expense.allocations.map((item) => ({
        membershipId: item.membershipId.toString(),
        weightBasisPoints: item.weightBasisPoints,
        amount: item.amount.toFixed(2),
      })),
    };
    const result = await this.database.execute<{ persisted: boolean }>(sql`
      select public.persist_household_expense_from_core(
        ${input.actorId.toString()}::uuid, ${input.requestId.toString()}::uuid,
        ${JSON.stringify(snapshot)}::jsonb
      ) as persisted
    `);
    return result.rows[0]?.persisted === true;
  }

  async listForSelectedHousehold(
    input: Parameters<ExpenseQueryRepository["listForSelectedHousehold"]>[0],
  ) {
    const bounds = periodBounds(input.period);
    const result = await this.database.execute(sql`
      select public.list_my_household_expenses(${input.actorId.toString()}::uuid,
        ${bounds.from}::date, ${bounds.until}::date) as result
    `);
    return queryResult(result.rows[0]?.result);
  }

  async findVisibleForSelectedHousehold(
    input: Parameters<
      ExpenseQueryRepository["findVisibleForSelectedHousehold"]
    >[0],
  ) {
    const result = await this.database.execute(sql`
      select public.get_my_household_expense(${input.actorId.toString()}::uuid,
        ${input.expenseId.toString()}::uuid) as result
    `);
    const row = object(result.rows[0]?.result);
    if (row.status === "not-found") return { status: "not-found" as const };
    if (row.status !== "available" || row.expense === undefined)
      return queryResult(row);
    return {
      status: "available" as const,
      householdId: new HouseholdId(string(row.householdId)),
      expenses: [expense(row.expense)],
    };
  }
}
