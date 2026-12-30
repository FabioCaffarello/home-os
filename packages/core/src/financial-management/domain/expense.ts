import { AgreementId, AgreementVersionId } from "@home-os/core/agreements";
import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import { Entity, Money } from "@home-os/kernel";
import {
  allocateExpense,
  type ExpenseAllocation,
  type ExpenseAllocationBasis,
} from "./allocation";
import { CivilDate, EXPENSE_TIME_ZONE } from "./civil-date";
import { isExpenseCategory, type ExpenseCategory } from "./expense-category";
import { ExpenseId } from "./expense-id";

export type ExpenseState = "realized";

/** Immutable fact about an expense declared as fully paid by one participant. */
export class Expense extends Entity<ExpenseId> {
  readonly allocations: readonly ExpenseAllocation[];
  readonly allocationKind: ExpenseAllocationBasis["kind"];
  readonly agreementId: AgreementId | null;
  readonly agreementVersionId: AgreementVersionId | null;
  readonly occurredOn: CivilDate;
  readonly registeredAtMs: number;

  private constructor(input: {
    id: ExpenseId;
    householdId: HouseholdId;
    amount: Money;
    description: string;
    category: ExpenseCategory;
    occurredOn: CivilDate;
    timeZone: string;
    registeredAt: Date;
    authorMembershipId: HouseholdMembershipId;
    payerMembershipId: HouseholdMembershipId;
    basis: ExpenseAllocationBasis;
    allocations?: readonly ExpenseAllocation[];
  }) {
    super(input.id);
    if (
      !(input.id instanceof ExpenseId) ||
      !(input.householdId instanceof HouseholdId) ||
      !(input.authorMembershipId instanceof HouseholdMembershipId) ||
      !(input.payerMembershipId instanceof HouseholdMembershipId) ||
      !(input.occurredOn instanceof CivilDate)
    )
      throw new TypeError("Expense identity is inconsistent");
    if (input.timeZone !== EXPENSE_TIME_ZONE)
      throw new RangeError(
        "Expense timezone is not supported for this version",
      );
    if (!(input.amount instanceof Money))
      throw new TypeError("Expense amount is invalid");
    if (!isExpenseCategory(input.category))
      throw new RangeError("Expense category is invalid");
    if (
      !(input.registeredAt instanceof Date) ||
      !Number.isFinite(input.registeredAt.getTime())
    )
      throw new RangeError("Expense registration instant is invalid");
    const description = input.description.trim();
    const descriptionLength = [...description].length;
    if (descriptionLength < 1 || descriptionLength > 140)
      throw new RangeError(
        "Expense description must contain 1 to 140 characters",
      );
    const expected = allocateExpense(input.amount, input.basis);
    if (input.allocations) {
      if (input.allocations.length !== expected.length)
        throw new RangeError(
          "Persisted expense allocations do not match the terms",
        );
      const persistedById = new Map(
        input.allocations.map((item) => [item.membershipId.toString(), item]),
      );
      if (persistedById.size !== expected.length)
        throw new RangeError(
          "Persisted expense allocations contain duplicates",
        );
      for (const computed of expected) {
        const persisted = persistedById.get(computed.membershipId.toString());
        if (
          !persisted?.membershipId.equals(computed.membershipId) ||
          persisted.weightBasisPoints !== computed.weightBasisPoints ||
          !persisted.amount.equals(computed.amount)
        )
          throw new RangeError(
            "Persisted expense allocation is inconsistent with its terms",
          );
      }
    }
    this.householdId = input.householdId;
    this.amount = input.amount;
    this.description = description;
    this.category = input.category;
    this.occurredOn = input.occurredOn;
    this.registeredAtMs = input.registeredAt.getTime();
    this.authorMembershipId = input.authorMembershipId;
    this.payerMembershipId = input.payerMembershipId;
    this.allocationKind = input.basis.kind;
    this.agreementVersionId =
      input.basis.kind === "agreement" ? input.basis.agreementVersionId : null;
    this.agreementId =
      input.basis.kind === "agreement" ? input.basis.agreementId : null;
    this.allocations = Object.freeze(
      expected.map((allocation) => Object.freeze(allocation)),
    );
    Object.freeze(this);
  }

  readonly householdId: HouseholdId;
  readonly amount: Money;
  readonly description: string;
  readonly category: ExpenseCategory;
  readonly authorMembershipId: HouseholdMembershipId;
  readonly payerMembershipId: HouseholdMembershipId;

  static record(input: {
    id: ExpenseId;
    householdId: HouseholdId;
    amount: Money;
    description: string;
    category: ExpenseCategory;
    occurredOn: CivilDate;
    timeZone: typeof EXPENSE_TIME_ZONE;
    registeredAt: Date;
    authorMembershipId: HouseholdMembershipId;
    payerMembershipId: HouseholdMembershipId;
    basis: ExpenseAllocationBasis;
  }): Expense {
    if (!input.authorMembershipId.equals(input.payerMembershipId))
      throw new RangeError(
        "The first version requires the author to be the payer",
      );
    return new Expense(input);
  }

  /** Reconstitution verifies stored allocations against frozen terms instead of coercing malformed rows. */
  static reconstitute(input: {
    id: ExpenseId;
    householdId: HouseholdId;
    amount: Money;
    description: string;
    category: unknown;
    occurredOn: CivilDate;
    timeZone: unknown;
    registeredAt: Date;
    authorMembershipId: HouseholdMembershipId;
    payerMembershipId: HouseholdMembershipId;
    allocationKind: unknown;
    agreementVersionId: AgreementVersionId | null;
    agreementId: AgreementId | null;
    allocationTerms: readonly {
      membershipId: HouseholdMembershipId;
      weightBasisPoints: number | null;
    }[];
    allocations: readonly ExpenseAllocation[];
  }): Expense {
    if (input.timeZone !== EXPENSE_TIME_ZONE)
      throw new RangeError("Persisted expense timezone is invalid");
    if (
      input.allocationKind !== "equal" &&
      input.allocationKind !== "custom" &&
      input.allocationKind !== "agreement"
    )
      throw new RangeError("Persisted expense allocation kind is invalid");
    if (
      (input.allocationKind === "agreement") !==
      (input.agreementVersionId !== null)
    )
      throw new RangeError(
        "Persisted agreement reference does not match allocation kind",
      );
    if ((input.allocationKind === "agreement") !== (input.agreementId != null))
      throw new RangeError(
        "Persisted agreement identity does not match allocation kind",
      );
    if (
      input.agreementVersionId !== null &&
      !(input.agreementVersionId instanceof AgreementVersionId)
    )
      throw new TypeError("Persisted agreement version identity is invalid");
    if (
      input.agreementId !== null &&
      !(input.agreementId instanceof AgreementId)
    )
      throw new TypeError("Persisted agreement identity is invalid");
    const terms =
      input.allocationKind === "equal"
        ? []
        : input.allocationTerms.map((term) => {
            if (term.weightBasisPoints === null)
              throw new RangeError(
                "Weighted allocation term is missing its weight",
              );
            return {
              membershipId: term.membershipId,
              weightBasisPoints: term.weightBasisPoints,
            };
          });
    let basis: ExpenseAllocationBasis;
    if (input.allocationKind === "equal") {
      basis = {
        kind: "equal",
        participantIds: input.allocationTerms.map((term) => term.membershipId),
      };
    } else if (input.allocationKind === "custom") {
      basis = { kind: "custom", participants: terms };
    } else {
      const agreementId = input.agreementId;
      const agreementVersionId = input.agreementVersionId;
      if (!agreementId || !agreementVersionId)
        throw new RangeError("Persisted agreement reference is incomplete");
      basis = {
        kind: "agreement",
        agreementId,
        agreementVersionId,
        participants: terms,
      };
    }
    if (
      input.allocationKind === "equal" &&
      input.allocationTerms.some((term) => term.weightBasisPoints !== null)
    )
      throw new RangeError(
        "Equal allocation must not persist proportional weights",
      );
    if (input.allocationKind === "equal") {
      const allocatedIds = new Set(
        input.allocations.map((entry) => entry.membershipId.toString()),
      );
      const termIds = new Set(
        input.allocationTerms.map((entry) => entry.membershipId.toString()),
      );
      if (
        allocatedIds.size !== termIds.size ||
        [...allocatedIds].some((id) => !termIds.has(id))
      )
        throw new RangeError(
          "Persisted equal allocation terms do not match participants",
        );
    }
    const expense = new Expense({
      ...input,
      category: input.category as ExpenseCategory,
      timeZone: EXPENSE_TIME_ZONE,
      basis,
    });
    if (!input.authorMembershipId.equals(input.payerMembershipId))
      throw new RangeError("Persisted expense author and payer differ");
    return expense;
  }

  get registeredAt(): Date {
    return new Date(this.registeredAtMs);
  }

  allocationTerms(): readonly {
    membershipId: HouseholdMembershipId;
    weightBasisPoints: number | null;
  }[] {
    return Object.freeze(
      this.allocations.map(({ membershipId, weightBasisPoints }) =>
        Object.freeze({ membershipId, weightBasisPoints }),
      ),
    );
  }

  matchesRegistrationIntent(input: {
    householdId: HouseholdId;
    amount: Money;
    description: string;
    category: ExpenseCategory;
    occurredOn: CivilDate;
    authorMembershipId: HouseholdMembershipId;
    payerMembershipId: HouseholdMembershipId;
    basis: ExpenseAllocationBasis;
  }): boolean {
    if (
      !this.householdId.equals(input.householdId) ||
      !this.amount.equals(input.amount) ||
      this.description !== input.description.trim() ||
      this.category !== input.category ||
      !this.occurredOn.equals(input.occurredOn) ||
      !this.authorMembershipId.equals(input.authorMembershipId) ||
      !this.payerMembershipId.equals(input.payerMembershipId) ||
      this.allocationKind !== input.basis.kind
    )
      return false;
    if (input.basis.kind === "agreement") {
      if (
        !this.agreementId?.equals(input.basis.agreementId) ||
        !this.agreementVersionId?.equals(input.basis.agreementVersionId)
      )
        return false;
    } else if (this.agreementVersionId !== null) return false;
    const requested =
      input.basis.kind === "equal"
        ? input.basis.participantIds.map((membershipId) => ({
            membershipId,
            weightBasisPoints: null,
          }))
        : input.basis.participants;
    const canonical = [...requested].sort((a, b) =>
      a.membershipId.toString() < b.membershipId.toString()
        ? -1
        : a.membershipId.toString() > b.membershipId.toString()
          ? 1
          : 0,
    );
    const stored = this.allocationTerms();
    return (
      canonical.length === stored.length &&
      canonical.every((term, index) => {
        const persisted = stored[index];
        return (
          persisted !== undefined &&
          term.membershipId.equals(persisted.membershipId) &&
          term.weightBasisPoints === persisted.weightBasisPoints
        );
      })
    );
  }

  toJSON(): unknown {
    return {
      id: this.id.toString(),
      householdId: this.householdId.toString(),
      amount: this.amount.toJSON(),
      description: this.description,
      category: this.category,
      occurredOn: this.occurredOn.toJSON(),
      timeZone: EXPENSE_TIME_ZONE,
      registeredAt: this.registeredAt.toISOString(),
      authorMembershipId: this.authorMembershipId.toString(),
      payerMembershipId: this.payerMembershipId.toString(),
      allocationKind: this.allocationKind,
      agreementId: this.agreementId?.toString() ?? null,
      agreementVersionId: this.agreementVersionId?.toString() ?? null,
      allocations: this.allocations.map((item) => ({
        membershipId: item.membershipId.toString(),
        weightBasisPoints: item.weightBasisPoints,
        amount: item.amount.toJSON(),
      })),
    };
  }
}
