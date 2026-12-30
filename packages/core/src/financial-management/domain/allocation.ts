import type { HouseholdMembershipId } from "@home-os/core/household";
import type { Money } from "@home-os/kernel";
import { Decimal } from "@home-os/kernel";
import { Money as MoneyValue } from "@home-os/kernel";
import type { AgreementId, AgreementVersionId } from "@home-os/core/agreements";

export type WeightedParticipant = Readonly<{
  membershipId: HouseholdMembershipId;
  weightBasisPoints: number;
}>;

export type ExpenseAllocationBasis =
  | Readonly<{
      kind: "equal";
      participantIds: readonly HouseholdMembershipId[];
    }>
  | Readonly<{
      kind: "custom";
      participants: readonly WeightedParticipant[];
    }>
  | Readonly<{
      kind: "agreement";
      agreementId: AgreementId;
      agreementVersionId: AgreementVersionId;
      participants: readonly WeightedParticipant[];
    }>;

export type ExpenseAllocation = Readonly<{
  membershipId: HouseholdMembershipId;
  weightBasisPoints: number | null;
  amount: Money;
}>;

export const BRL_MINOR_UNITS = 2;
export const MAX_EXPENSE_AMOUNT = "9999999999999999.99";
const BASIS_POINT_SCALE = 10_000;

/** Domain-owned exact largest-remainder allocation, stable by canonical membership ID. */
export function allocateExpense(
  total: Money,
  basis: ExpenseAllocationBasis,
): readonly ExpenseAllocation[] {
  if (total.currency !== "BRL") throw new RangeError("Only BRL is supported");
  if (!total.isPositive())
    throw new RangeError("Expense amount must be positive");
  if (total.amount.decimalPlaces() > BRL_MINOR_UNITS)
    throw new RangeError("Expense amount cannot have fractions of a cent");
  if (total.gt(MoneyValue.of(MAX_EXPENSE_AMOUNT, "BRL")))
    throw new RangeError("Expense amount exceeds the supported limit");
  const participantIds =
    basis.kind === "equal"
      ? basis.participantIds
      : basis.participants.map((participant) => participant.membershipId);
  if (participantIds.length < 1 || participantIds.length > 50)
    throw new RangeError("An expense requires one to fifty participants");

  const canonicalIds = [...participantIds].sort(compareMembershipIds);
  if (new Set(canonicalIds.map(String)).size !== canonicalIds.length)
    throw new RangeError("Expense participants must be unique");

  const weights =
    basis.kind === "equal"
      ? canonicalIds.map((membershipId) => ({
          membershipId,
          weightBasisPoints: null as number | null,
        }))
      : validateWeightedBasis(basis, canonicalIds);
  const denominator =
    basis.kind === "equal" ? canonicalIds.length : BASIS_POINT_SCALE;
  const numeratorWeights =
    basis.kind === "equal"
      ? canonicalIds.map(() => 1)
      : weights.map((entry) => {
          if (entry.weightBasisPoints === null)
            throw new RangeError("Weighted allocation term has no weight");
          return entry.weightBasisPoints;
        });

  const cents = total.amount.times(100);
  if (!cents.isInteger())
    throw new RangeError("Expense amount is not an exact cent value");
  const portions = canonicalIds.map((membershipId, index) => {
    const numeratorWeight = numeratorWeights[index];
    const weight = weights[index];
    if (numeratorWeight === undefined || weight === undefined)
      throw new RangeError("Allocation participant facts are incomplete");
    const numerator = cents.times(numeratorWeight);
    const base = numerator.dividedToIntegerBy(denominator);
    return {
      membershipId,
      base,
      remainder: numerator.modulo(denominator),
      weightBasisPoints: weight.weightBasisPoints,
    };
  });
  const baseTotal = portions.reduce(
    (sum, portion) => sum.plus(portion.base),
    new Decimal(0),
  );
  const remainderCount = cents.minus(baseTotal).toNumber();
  if (
    !Number.isSafeInteger(remainderCount) ||
    remainderCount < 0 ||
    remainderCount >= canonicalIds.length
  )
    throw new RangeError(
      "Allocation remainder is outside its deterministic bounds",
    );
  const byRemainder = [...portions].sort((left, right) => {
    const remainderOrder = right.remainder.comparedTo(left.remainder);
    return (
      remainderOrder ||
      compareMembershipIds(left.membershipId, right.membershipId)
    );
  });
  const extraIds = new Set(
    byRemainder
      .slice(0, remainderCount)
      .map((portion) => String(portion.membershipId)),
  );
  const allocations = portions.map((portion) => ({
    membershipId: portion.membershipId,
    weightBasisPoints: portion.weightBasisPoints,
    amount: MoneyValue.of(
      portion.base
        .plus(extraIds.has(String(portion.membershipId)) ? 1 : 0)
        .dividedBy(100),
      "BRL",
    ),
  }));
  const allocated = allocations.reduce(
    (sum, entry) => sum.plus(entry.amount),
    MoneyValue.zero("BRL"),
  );
  if (!allocated.equals(total))
    throw new RangeError("Expense allocations do not conserve the total");
  return Object.freeze(allocations.map((entry) => Object.freeze(entry)));
}

function validateWeightedBasis(
  basis: Exclude<ExpenseAllocationBasis, { kind: "equal" }>,
  canonicalIds: readonly HouseholdMembershipId[],
): readonly {
  membershipId: HouseholdMembershipId;
  weightBasisPoints: number;
}[] {
  if (basis.participants.length !== canonicalIds.length)
    throw new RangeError(
      "Allocation terms must match the explicit participants",
    );
  const terms = [...basis.participants].sort((a, b) =>
    compareMembershipIds(a.membershipId, b.membershipId),
  );
  for (let index = 0; index < terms.length; index += 1) {
    const term = terms[index];
    const membershipId = canonicalIds[index];
    if (!term || !membershipId)
      throw new RangeError("Allocation participant facts are incomplete");
    if (!term.membershipId.equals(membershipId))
      throw new RangeError(
        "Allocation terms must match the explicit participants",
      );
    if (
      !Number.isSafeInteger(term.weightBasisPoints) ||
      term.weightBasisPoints < 1 ||
      term.weightBasisPoints > 10_000
    )
      throw new RangeError("Allocation weights must be positive basis points");
  }
  if (
    terms.reduce((sum, term) => sum + term.weightBasisPoints, 0) !==
    BASIS_POINT_SCALE
  )
    throw new RangeError(
      "Allocation weights must total exactly 10,000 basis points",
    );
  return terms;
}

function compareMembershipIds(
  left: HouseholdMembershipId,
  right: HouseholdMembershipId,
): number {
  const a = left.toString();
  const b = right.toString();
  return a < b ? -1 : a > b ? 1 : 0;
}
