import {
  AgreementId,
  AgreementTerms,
  AgreementVersion,
  AgreementVersionId,
  HouseholdAgreement,
} from "@home-os/core/agreements";
import {
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { describe, expect, it } from "vitest";
import {
  PreviewSharedExpense,
  RecordSharedExpense,
} from "../src/financial-management";
import { DomainTestScenario } from "./support/domain-test-scenario";
import { InMemoryExpenseCommandStore } from "./support/financial-management/in-memory-expense-command-store";

function setup() {
  const scenario = new DomainTestScenario(new Date("2026-12-31T16:00:00.000Z"));
  const householdId = new HouseholdId(scenario.uuid().toString());
  const actorId = new ApplicationUserId(scenario.uuid().toString());
  const participantId = new ApplicationUserId(scenario.uuid().toString());
  const actorMembership = HouseholdMembership.create({
    id: new HouseholdMembershipId(scenario.uuid().toString()),
    householdId,
    applicationUserId: actorId,
    role: "member",
    createdAt: new Date("2026-11-01T12:00:00.000Z"),
    selected: true,
  });
  const participantMembership = HouseholdMembership.create({
    id: new HouseholdMembershipId(scenario.uuid().toString()),
    householdId,
    applicationUserId: participantId,
    role: "member",
    createdAt: new Date("2026-11-01T12:00:00.000Z"),
  });
  const store = new InMemoryExpenseCommandStore();
  store.seedMembership(actorMembership);
  store.seedMembership(participantMembership);
  const input = {
    principal: { userId: actorId },
    expenseId: scenario.uuid().toString(),
    requestId: scenario.uuid().toString(),
    householdId: householdId.toString(),
    amount: "10.01",
    description: "Compra de mercado",
    category: "groceries",
    occurredOn: "2026-12-29",
    allocation: {
      kind: "equal" as const,
      participantMembershipIds: [
        actorMembership.id.toString(),
        participantMembership.id.toString(),
      ],
    },
  };
  const now = () => scenario.clock.now();
  return {
    scenario,
    actorId,
    actorMembership,
    participantMembership,
    store,
    input,
    now,
  };
}

describe("Financial Management expense application", () => {
  it("previews and records only the exact reviewed allocation", async () => {
    const fixture = setup();
    const preview = await new PreviewSharedExpense(
      fixture.store,
      fixture.now,
    ).execute(fixture.input);
    expect(preview).toMatchObject({
      ok: true,
      value: { amount: "10.01", timeZone: "America/Sao_Paulo" },
    });
    expect(fixture.store.persisted()).toHaveLength(0);
    if (!preview.ok) throw new Error("Expected a valid preview");
    const result = await new RecordSharedExpense(
      fixture.store,
      fixture.now,
    ).execute({
      ...fixture.input,
      reviewed: preview.value,
    });
    expect(result).toMatchObject({ ok: true, value: { replayed: false } });
    expect(fixture.store.persisted()).toHaveLength(1);
    expect(
      fixture.store
        .persisted()[0]
        ?.allocations.map((entry) => entry.amount.toFixed()),
    ).toEqual(["5.01", "5.00"]);
  });

  it("rejects a changed review and preserves the failed transaction", async () => {
    const fixture = setup();
    const preview = await new PreviewSharedExpense(
      fixture.store,
      fixture.now,
    ).execute(fixture.input);
    if (!preview.ok) throw new Error("Expected a valid preview");
    const result = await new RecordSharedExpense(
      fixture.store,
      fixture.now,
    ).execute({
      ...fixture.input,
      amount: "10.02",
      reviewed: preview.value,
    });
    expect(result).toEqual({ ok: false, error: "review-changed" });
    expect(fixture.store.persisted()).toHaveLength(0);
  });

  it("replays an identical idempotency key and rejects divergent payloads", async () => {
    const fixture = setup();
    const preview = await new PreviewSharedExpense(
      fixture.store,
      fixture.now,
    ).execute(fixture.input);
    if (!preview.ok) throw new Error("Expected a valid preview");
    const command = new RecordSharedExpense(fixture.store, fixture.now);
    const first = await command.execute({
      ...fixture.input,
      reviewed: preview.value,
    });
    const replay = await command.execute({
      ...fixture.input,
      reviewed: preview.value,
    });
    expect(first).toMatchObject({ ok: true, value: { replayed: false } });
    expect(replay).toMatchObject({ ok: true, value: { replayed: true } });
    const divergent = await command.execute({
      ...fixture.input,
      amount: "99.00",
      reviewed: preview.value,
    });
    expect(divergent).toEqual({ ok: false, error: "conflict" });
    expect(fixture.store.persisted()).toHaveLength(1);
  });

  it("requires the exact active selected membership and active participants for the full civil day", async () => {
    const fixture = setup();
    const otherHousehold = new HouseholdId(fixture.scenario.uuid().toString());
    const denied = await new PreviewSharedExpense(
      fixture.store,
      fixture.now,
    ).execute({
      ...fixture.input,
      householdId: otherHousehold.toString(),
    });
    expect(denied).toEqual({ ok: false, error: "not-authorized" });
    const ineligible = await new PreviewSharedExpense(
      fixture.store,
      fixture.now,
    ).execute({
      ...fixture.input,
      allocation: {
        kind: "equal",
        participantMembershipIds: [fixture.scenario.uuid().toString()],
      },
    });
    expect(ineligible).toEqual({ ok: false, error: "membership-ineligible" });
  });

  it("does not report a failed persistence as a successful expense", async () => {
    const fixture = setup();
    const preview = await new PreviewSharedExpense(
      fixture.store,
      fixture.now,
    ).execute(fixture.input);
    if (!preview.ok) throw new Error("Expected a valid preview");
    fixture.store.failNextWrite();
    const result = await new RecordSharedExpense(
      fixture.store,
      fixture.now,
    ).execute({
      ...fixture.input,
      reviewed: preview.value,
    });
    expect(result).toEqual({ ok: false, error: "conflict" });
    expect(fixture.store.persisted()).toHaveLength(0);
  });

  it("requires explicit Agreement version selection when versions overlap an occurrence day", async () => {
    const fixture = setup();
    const agreementId = new AgreementId(fixture.scenario.uuid().toString());
    const terms = new AgreementTerms([
      {
        membershipId: fixture.actorMembership.id,
        applicationUserId: fixture.actorId,
        weightBasisPoints: 6000,
      },
      {
        membershipId: fixture.participantMembership.id,
        applicationUserId: fixture.participantMembership.applicationUserId,
        weightBasisPoints: 4000,
      },
    ]);
    const firstVersionId = new AgreementVersionId(
      fixture.scenario.uuid().toString(),
    );
    const secondVersionId = new AgreementVersionId(
      fixture.scenario.uuid().toString(),
    );
    const oldVersion = AgreementVersion.reconstitute({
      id: firstVersionId,
      agreementId,
      householdId: fixture.actorMembership.householdId,
      sequence: 1,
      state: "superseded",
      proposedByUserId: fixture.actorId,
      proposedAt: new Date("2026-11-30T12:00:00.000Z"),
      terms,
      effectiveFrom: new Date("2026-12-01T03:00:00.000Z"),
      effectiveUntil: new Date("2026-12-29T13:00:00.000Z"),
      consents: terms.participants.map((participant) => ({
        membershipId: participant.membershipId,
        decision: "confirmed",
        decidedAt: new Date("2026-12-01T03:00:00.000Z"),
      })),
    });
    const newVersion = AgreementVersion.reconstitute({
      id: secondVersionId,
      agreementId,
      householdId: fixture.actorMembership.householdId,
      sequence: 2,
      state: "active",
      proposedByUserId: fixture.actorId,
      proposedAt: new Date("2026-12-29T12:30:00.000Z"),
      terms,
      effectiveFrom: new Date("2026-12-29T13:00:00.000Z"),
      consents: terms.participants.map((participant) => ({
        membershipId: participant.membershipId,
        decision: "confirmed",
        decidedAt: new Date("2026-12-29T13:00:00.000Z"),
      })),
    });
    fixture.store.setAgreementResult({
      status: "available",
      householdId: fixture.actorMembership.householdId,
      agreement: HouseholdAgreement.reconstitute({
        id: agreementId,
        householdId: fixture.actorMembership.householdId,
        versions: [oldVersion, newVersion],
      }),
    });
    const preview = new PreviewSharedExpense(fixture.store, fixture.now);
    const base = {
      ...fixture.input,
      allocation: {
        kind: "agreement" as const,
        participantMembershipIds: [
          fixture.actorMembership.id.toString(),
          fixture.participantMembership.id.toString(),
        ],
      },
    };
    expect(await preview.execute(base)).toEqual({
      ok: false,
      error: "agreement-version-required",
    });
    const selected = await preview.execute({
      ...base,
      allocation: {
        ...base.allocation,
        agreementVersionId: firstVersionId.toString(),
      },
    });
    expect(selected).toMatchObject({
      ok: true,
      value: { agreementVersionId: firstVersionId.toString() },
    });
    const before = await preview.execute({
      ...base,
      occurredOn: "2026-12-28",
      allocation: {
        ...base.allocation,
        agreementVersionId: firstVersionId.toString(),
      },
    });
    expect(before).toMatchObject({
      ok: true,
      value: { agreementVersionId: firstVersionId.toString() },
    });
    const nextVersionBeforeStart = await preview.execute({
      ...base,
      occurredOn: "2026-12-28",
      allocation: {
        ...base.allocation,
        agreementVersionId: secondVersionId.toString(),
      },
    });
    expect(nextVersionBeforeStart).toEqual({
      ok: false,
      error: "agreement-not-applicable",
    });
    const after = await preview.execute({
      ...base,
      occurredOn: "2026-12-30",
    });
    expect(after).toMatchObject({
      ok: true,
      value: { agreementVersionId: secondVersionId.toString() },
    });
  });
});
