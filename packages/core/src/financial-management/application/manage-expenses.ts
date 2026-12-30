import type { AgreementVersion } from "@home-os/core/agreements";
import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import { Money, Uuid, type Result } from "@home-os/kernel";
import type { UnitOfWork } from "@home-os/kernel";
import {
  civilDateAtInstant,
  civilDayBounds,
  CivilDate,
  EXPENSE_TIME_ZONE,
} from "../domain/civil-date";
import {
  isExpenseCategory,
  type ExpenseCategory,
} from "../domain/expense-category";
import { Expense } from "../domain/expense";
import { ExpenseId } from "../domain/expense-id";
import type { ExpenseAllocationBasis } from "../domain/allocation";
import type {
  ExpenseCommandRepositories,
  ExpenseQueryRepository,
} from "./expense.repository";
import type { ExpenseError } from "./expense-errors";

export type ExpenseAllocationRequest =
  | { kind: "equal"; participantMembershipIds: readonly string[] }
  | {
      kind: "custom";
      participants: readonly {
        membershipId: string;
        weightBasisPoints: number;
      }[];
    }
  | {
      kind: "agreement";
      agreementVersionId?: string;
      participantMembershipIds: readonly string[];
    };

export type ExpenseRegistrationRequest = {
  expenseId: string;
  requestId: string;
  householdId: string;
  amount: string;
  description: string;
  category: unknown;
  occurredOn: string;
  allocation: ExpenseAllocationRequest;
};

export type ExpensePreview = {
  expenseId: string;
  requestId: string;
  householdId: string;
  amount: string;
  description: string;
  category: ExpenseCategory;
  occurredOn: string;
  timeZone: typeof EXPENSE_TIME_ZONE;
  allocationKind: ExpenseAllocationBasis["kind"];
  agreementVersionId: string | null;
  allocations: readonly {
    membershipId: string;
    weightBasisPoints: number | null;
    amount: string;
  }[];
};

type Prepared = {
  expense: Expense;
  requestId: Uuid;
  occurrenceStart: Date;
  occurrenceEnd: Date;
  replayed: boolean;
};

type ParsedRequest = {
  expenseId: ExpenseId;
  requestId: Uuid;
  householdId: HouseholdId;
  amount: Money;
  occurredOn: CivilDate;
  occurrenceStart: Date;
  occurrenceEnd: Date;
  participantIds: HouseholdMembershipId[];
  category: ExpenseCategory;
};

function fail<Value = never>(error: ExpenseError): Result<Value, ExpenseError> {
  return { ok: false, error };
}

function versionOverlapsDay(version: AgreementVersion, start: Date, end: Date) {
  const from = version.effectiveFrom;
  const until = version.effectiveUntil;
  return (
    (version.state === "active" || version.state === "superseded") &&
    from !== null &&
    from < end &&
    (until === null || until > start)
  );
}

function basisFromRequest(input: {
  allocation: ExpenseAllocationRequest;
  version: AgreementVersion | null;
}): ExpenseAllocationBasis | null {
  if (input.allocation.kind === "equal") {
    if (input.version) return null;
    return {
      kind: "equal",
      participantIds: input.allocation.participantMembershipIds.map(
        (id) => new HouseholdMembershipId(id),
      ),
    };
  }
  if (input.allocation.kind === "custom") {
    if (input.version) return null;
    return {
      kind: "custom",
      participants: input.allocation.participants.map((item) => ({
        membershipId: new HouseholdMembershipId(item.membershipId),
        weightBasisPoints: item.weightBasisPoints,
      })),
    };
  }
  if (
    !input.version ||
    (input.allocation.agreementVersionId !== undefined &&
      input.version.id.toString() !== input.allocation.agreementVersionId)
  )
    return null;
  return {
    kind: "agreement",
    agreementId: input.version.agreementId,
    agreementVersionId: input.version.id,
    participants: input.version.terms.participants.map((participant) => ({
      membershipId: participant.membershipId,
      weightBasisPoints: participant.weightBasisPoints,
    })),
  };
}

async function prepare(
  input: ExpenseRegistrationRequest,
  principal: AuthenticatedPrincipal,
  repositories: ExpenseCommandRepositories,
  now: Date,
): Promise<Result<Prepared, ExpenseError>> {
  let parsed: ParsedRequest;
  try {
    if (!isExpenseCategory(input.category)) return fail("invalid-input");
    const expenseId = new ExpenseId(input.expenseId);
    const requestId = new Uuid(input.requestId);
    const householdId = new HouseholdId(input.householdId);
    const occurredOn = CivilDate.parse(input.occurredOn);
    const currentDate = civilDateAtInstant(now, EXPENSE_TIME_ZONE);
    if (occurredOn.compare(currentDate) > 0) return fail("invalid-input");
    const { start, end } = civilDayBounds(occurredOn, EXPENSE_TIME_ZONE);
    const amount = Money.of(input.amount, "BRL");
    const participantIds =
      input.allocation.kind === "custom"
        ? input.allocation.participants.map(
            (participant) =>
              new HouseholdMembershipId(participant.membershipId),
          )
        : input.allocation.participantMembershipIds.map(
            (membershipId) => new HouseholdMembershipId(membershipId),
          );
    parsed = {
      expenseId,
      requestId,
      householdId,
      amount,
      occurredOn,
      occurrenceStart: start,
      occurrenceEnd: end,
      participantIds,
      category: input.category,
    };
  } catch {
    return fail("invalid-input");
  }
  const {
    expenseId,
    requestId,
    householdId,
    amount,
    occurredOn,
    occurrenceStart: start,
    occurrenceEnd: end,
    participantIds,
    category,
  } = parsed;
  const facts = await repositories.expenses.lockForRegistration({
    actorId: principal.userId,
    householdId,
    requestId,
    participantIds,
  });
  if (!facts.accountActive) return fail("account-inactive");
  if (!facts.householdExists) return fail("not-authorized");
  if (!facts.selectedMembershipId) return fail("not-selected");
  const selectedFacts = facts.memberships.get(facts.selectedMembershipId);
  if (
    !selectedFacts?.membership ||
    !selectedFacts.accountActive ||
    !selectedFacts.membership.active ||
    !selectedFacts.membership.applicationUserId.equals(principal.userId) ||
    !selectedFacts.membership.householdId.equals(householdId)
  )
    return fail("not-selected");
  const selectedMembership = selectedFacts.membership;
  for (const participantId of participantIds) {
    const participant = facts.memberships.get(participantId.toString());
    if (
      !participant?.membership ||
      !participant.accountActive ||
      !participant.membership.active ||
      !participant.membership.householdId.equals(householdId) ||
      participant.membership.createdAt > start ||
      (participant.membership.endedAt !== null &&
        participant.membership.endedAt < end)
    )
      return fail("membership-ineligible");
  }

  let version: AgreementVersion | null = null;
  if (input.allocation.kind === "agreement") {
    const requestedVersionId = input.allocation.agreementVersionId;
    const agreements = await repositories.agreements.listForSelectedHousehold(
      principal.userId,
    );
    if (
      agreements.status !== "available" ||
      !agreements.householdId.equals(householdId)
    )
      return fail("agreement-unavailable");
    if (agreements.agreement?.blocked) return fail("agreement-unavailable");
    const overlapping = (agreements.agreement?.versions ?? []).filter(
      (candidate) => versionOverlapsDay(candidate, start, end),
    );
    if (!requestedVersionId && overlapping.length > 1)
      return fail("agreement-version-required");
    version =
      overlapping.find(
        (candidate) => candidate.id.toString() === requestedVersionId,
      ) ?? (requestedVersionId ? null : (overlapping[0] ?? null));
    if (!version) return fail("agreement-not-applicable");
    if (
      !version.terms.participants.some((participant) =>
        participant.membershipId.equals(selectedMembership.id),
      )
    )
      return fail("not-authorized");
    const versionParticipantIds = version.terms.participants
      .map((participant) => participant.membershipId.toString())
      .sort();
    const requestedParticipantIds = participantIds.map(String).sort();
    if (
      versionParticipantIds.length !== requestedParticipantIds.length ||
      versionParticipantIds.some(
        (id, index) => id !== requestedParticipantIds[index],
      )
    )
      return fail("membership-ineligible");
  }
  const basis = basisFromRequest({ allocation: input.allocation, version });
  if (!basis) return fail("invalid-input");
  let expense: Expense;
  try {
    expense = Expense.record({
      id: expenseId,
      householdId,
      amount,
      description: input.description,
      category,
      occurredOn,
      timeZone: EXPENSE_TIME_ZONE,
      registeredAt: now,
      authorMembershipId: selectedMembership.id,
      payerMembershipId: selectedMembership.id,
      basis,
    });
  } catch {
    return fail("invalid-input");
  }
  if (facts.replay) {
    if (
      !facts.replay.matchesRegistrationIntent({
        householdId,
        amount,
        description: input.description,
        category,
        occurredOn,
        authorMembershipId: selectedMembership.id,
        payerMembershipId: selectedMembership.id,
        basis,
      })
    )
      return fail("conflict");
    return {
      ok: true,
      value: {
        expense: facts.replay,
        requestId,
        occurrenceStart: start,
        occurrenceEnd: end,
        replayed: true,
      },
    };
  }
  return {
    ok: true,
    value: {
      expense,
      requestId,
      occurrenceStart: start,
      occurrenceEnd: end,
      replayed: false,
    },
  };
}

function present(expense: Expense, requestId: Uuid): ExpensePreview {
  return {
    expenseId: expense.id.toString(),
    requestId: requestId.toString(),
    householdId: expense.householdId.toString(),
    amount: expense.amount.toFixed(2),
    description: expense.description,
    category: expense.category,
    occurredOn: expense.occurredOn.toString(),
    timeZone: EXPENSE_TIME_ZONE,
    allocationKind: expense.allocationKind,
    agreementVersionId: expense.agreementVersionId?.toString() ?? null,
    allocations: expense.allocations.map((allocation) => ({
      membershipId: allocation.membershipId.toString(),
      weightBasisPoints: allocation.weightBasisPoints,
      amount: allocation.amount.toFixed(2),
    })),
  };
}

function reviewMatches(
  expense: Expense,
  requestId: Uuid,
  review: ExpensePreview,
): boolean {
  if (review.requestId !== requestId.toString()) return false;
  const computed = present(expense, requestId);
  return JSON.stringify(computed) === JSON.stringify(review);
}

export class PreviewSharedExpense {
  constructor(
    private readonly unitOfWork: UnitOfWork<ExpenseCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(
    input: ExpenseRegistrationRequest & { principal: AuthenticatedPrincipal },
  ) {
    return this.unitOfWork.run<Result<ExpensePreview, ExpenseError>>(
      async (repositories) => {
        const result = await prepare(
          input,
          input.principal,
          repositories,
          this.now(),
        );
        return {
          kind: "rollback",
          value: result.ok
            ? {
                ok: true,
                value: present(result.value.expense, result.value.requestId),
              }
            : result,
        };
      },
    );
  }
}

export class RecordSharedExpense {
  constructor(
    private readonly unitOfWork: UnitOfWork<ExpenseCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(
    input: ExpenseRegistrationRequest & {
      principal: AuthenticatedPrincipal;
      reviewed: ExpensePreview;
    },
  ) {
    return this.unitOfWork.run<
      Result<{ expense: ExpensePreview; replayed: boolean }, ExpenseError>
    >(async (repositories) => {
      const result = await prepare(
        input,
        input.principal,
        repositories,
        this.now(),
      );
      if (!result.ok) return { kind: "rollback", value: result };
      if (
        !reviewMatches(
          result.value.expense,
          result.value.requestId,
          input.reviewed,
        )
      )
        return { kind: "rollback", value: fail("review-changed") };
      if (result.value.replayed)
        return {
          kind: "rollback",
          value: {
            ok: true,
            value: {
              expense: present(result.value.expense, result.value.requestId),
              replayed: true,
            },
          },
        };
      const persisted = await repositories.expenses.persist({
        actorId: input.principal.userId,
        requestId: result.value.requestId,
        expense: result.value.expense,
        occurrenceStart: result.value.occurrenceStart,
        occurrenceEnd: result.value.occurrenceEnd,
      });
      if (!persisted) return { kind: "rollback", value: fail("conflict") };
      return {
        kind: "commit",
        value: {
          ok: true,
          value: {
            expense: present(result.value.expense, result.value.requestId),
            replayed: false,
          },
        },
      };
    });
  }
}

export class ListSharedExpenses {
  constructor(private readonly expenses: ExpenseQueryRepository) {}
  execute(input: {
    principal: AuthenticatedPrincipal;
    period: import("@home-os/kernel").Period;
  }) {
    return this.expenses.listForSelectedHousehold({
      actorId: input.principal.userId,
      period: input.period,
    });
  }
}

export class GetSharedExpense {
  constructor(private readonly expenses: ExpenseQueryRepository) {}
  execute(input: { principal: AuthenticatedPrincipal; expenseId: Uuid }) {
    return this.expenses.findVisibleForSelectedHousehold({
      actorId: input.principal.userId,
      expenseId: new ExpenseId(input.expenseId.toString()),
    });
  }
}
