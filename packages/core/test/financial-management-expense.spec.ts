import { AgreementId, AgreementVersionId } from "@home-os/core/agreements";
import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import { Money } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { allocateExpense } from "../src/financial-management/domain/allocation";
import {
  CivilDate,
  civilDayBounds,
  EXPENSE_TIME_ZONE,
} from "../src/financial-management/domain/civil-date";
import { Expense } from "../src/financial-management/domain/expense";
import { ExpenseId } from "../src/financial-management/domain/expense-id";

const ids = [
  new HouseholdMembershipId("00000000-0000-4000-8000-000000000001"),
  new HouseholdMembershipId("00000000-0000-4000-8000-000000000002"),
  new HouseholdMembershipId("00000000-0000-4000-8000-000000000003"),
] as const;

describe("Financial Management expense allocations", () => {
  it("resolves a household civil day without inventing an occurrence time", () => {
    const bounds = civilDayBounds(
      CivilDate.parse("2026-12-29"),
      EXPENSE_TIME_ZONE,
    );
    expect(bounds.start.toISOString()).toBe("2026-12-29T03:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2026-12-30T03:00:00.000Z");
  });
  it("resolves the full civil date when daylight saving skipped midnight", () => {
    const bounds = civilDayBounds(
      CivilDate.parse("2018-11-04"),
      EXPENSE_TIME_ZONE,
    );
    expect(bounds.start.toISOString()).toBe("2018-11-04T03:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2018-11-05T02:00:00.000Z");
  });
  it("conserves a proportional 60/40 expense exactly", () => {
    const result = allocateExpense(Money.of("100.00", "BRL"), {
      kind: "agreement",
      agreementId: new AgreementId("00000000-0000-4000-8000-000000000009"),
      agreementVersionId: new AgreementVersionId(
        "00000000-0000-4000-8000-000000000010",
      ),
      participants: [
        { membershipId: ids[0], weightBasisPoints: 6000 },
        { membershipId: ids[1], weightBasisPoints: 4000 },
      ],
    });
    expect(result.map((entry) => entry.amount.toFixed())).toEqual([
      "60.00",
      "40.00",
    ]);
  });

  it("supports one participant and conserves a three-participant 50/30/20 allocation", () => {
    const single = allocateExpense(Money.of("7.25", "BRL"), {
      kind: "custom",
      participants: [{ membershipId: ids[0], weightBasisPoints: 10_000 }],
    });
    expect(single.map((entry) => entry.amount.toFixed())).toEqual(["7.25"]);

    const multiple = allocateExpense(Money.of("120.00", "BRL"), {
      kind: "custom",
      participants: [
        { membershipId: ids[0], weightBasisPoints: 5_000 },
        { membershipId: ids[1], weightBasisPoints: 3_000 },
        { membershipId: ids[2], weightBasisPoints: 2_000 },
      ],
    });
    expect(multiple.map((entry) => entry.amount.toFixed())).toEqual([
      "60.00",
      "36.00",
      "24.00",
    ]);
  });

  it("uses the canonical membership order to resolve equal cent remainders independent of input order", () => {
    const forward = allocateExpense(Money.of("0.01", "BRL"), {
      kind: "equal",
      participantIds: ids,
    });
    const reversed = allocateExpense(Money.of("0.01", "BRL"), {
      kind: "equal",
      participantIds: [...ids].reverse(),
    });
    expect(forward.map((entry) => entry.amount.toFixed())).toEqual([
      "0.01",
      "0.00",
      "0.00",
    ]);
    expect(
      reversed.map((entry) => [
        entry.membershipId.toString(),
        entry.amount.toFixed(),
      ]),
    ).toEqual(
      forward.map((entry) => [
        entry.membershipId.toString(),
        entry.amount.toFixed(),
      ]),
    );
  });

  it("distributes tied largest remainders by membership ID and preserves the total", () => {
    const result = allocateExpense(Money.of("0.02", "BRL"), {
      kind: "custom",
      participants: ids.map((membershipId) => ({
        membershipId,
        weightBasisPoints: 3333 + (membershipId.equals(ids[0]) ? 1 : 0),
      })),
    });
    expect(result.map((entry) => entry.amount.toFixed())).toEqual([
      "0.01",
      "0.01",
      "0.00",
    ]);
    expect(
      result
        .reduce((sum, entry) => sum.plus(entry.amount), Money.zero("BRL"))
        .toFixed(),
    ).toBe("0.02");
  });

  it("rejects fractional cents, duplicate participants, and custom weights not totaling 10,000", () => {
    expect(() =>
      allocateExpense(Money.of("0.001", "BRL"), {
        kind: "equal",
        participantIds: [ids[0]],
      }),
    ).toThrow(/fractions of a cent/);
    expect(() =>
      allocateExpense(Money.of("1.00", "BRL"), {
        kind: "equal",
        participantIds: [ids[0], ids[0]],
      }),
    ).toThrow(/unique/);
    expect(() =>
      allocateExpense(Money.of("1.00", "BRL"), {
        kind: "custom",
        participants: [
          { membershipId: ids[0], weightBasisPoints: 5000 },
          { membershipId: ids[1], weightBasisPoints: 4999 },
        ],
      }),
    ).toThrow(/10,000/);
  });

  it("reconstitutes only when stored participant amounts match the frozen terms", () => {
    const expense = Expense.record({
      id: new ExpenseId("00000000-0000-4000-8000-000000000020"),
      householdId: new HouseholdId("00000000-0000-4000-8000-000000000030"),
      amount: Money.of("10.01", "BRL"),
      description: "Compra compartilhada",
      category: "groceries",
      occurredOn: CivilDate.parse("2026-12-29"),
      timeZone: EXPENSE_TIME_ZONE,
      registeredAt: new Date("2026-12-29T18:00:00.000Z"),
      authorMembershipId: ids[0],
      payerMembershipId: ids[0],
      basis: { kind: "equal", participantIds: ids },
    });
    const reconstituted = Expense.reconstitute({
      id: expense.id,
      householdId: expense.householdId,
      amount: expense.amount,
      description: expense.description,
      category: expense.category,
      occurredOn: expense.occurredOn,
      timeZone: EXPENSE_TIME_ZONE,
      registeredAt: expense.registeredAt,
      authorMembershipId: expense.authorMembershipId,
      payerMembershipId: expense.payerMembershipId,
      allocationKind: expense.allocationKind,
      agreementId: expense.agreementId,
      agreementVersionId: expense.agreementVersionId,
      allocationTerms: expense.allocationTerms(),
      allocations: expense.allocations,
    });
    expect(
      reconstituted.allocations.map((entry) => entry.amount.toFixed()),
    ).toEqual(["3.34", "3.34", "3.33"]);
    expect(() =>
      Expense.reconstitute({
        id: expense.id,
        householdId: expense.householdId,
        amount: expense.amount,
        description: expense.description,
        category: expense.category,
        occurredOn: expense.occurredOn,
        timeZone: EXPENSE_TIME_ZONE,
        registeredAt: expense.registeredAt,
        authorMembershipId: expense.authorMembershipId,
        payerMembershipId: expense.payerMembershipId,
        allocationKind: expense.allocationKind,
        agreementId: expense.agreementId,
        agreementVersionId: expense.agreementVersionId,
        allocationTerms: expense.allocationTerms(),
        allocations: expense.allocations.map((entry, index) =>
          index === 0 ? { ...entry, amount: Money.of("3.33", "BRL") } : entry,
        ),
      }),
    ).toThrow(/inconsistent/);
  });

  it("requires the author to be the sole payer in this increment", () => {
    expect(() =>
      Expense.record({
        id: new ExpenseId("00000000-0000-4000-8000-000000000021"),
        householdId: new HouseholdId("00000000-0000-4000-8000-000000000031"),
        amount: Money.of("1.00", "BRL"),
        description: "Conta",
        category: "utilities",
        occurredOn: CivilDate.parse("2026-12-29"),
        timeZone: EXPENSE_TIME_ZONE,
        registeredAt: new Date("2026-12-29T18:00:00.000Z"),
        authorMembershipId: ids[0],
        payerMembershipId: ids[1],
        basis: { kind: "equal", participantIds: [ids[0]] },
      }),
    ).toThrow(/author to be the payer/);
  });
});
