import {
  AgreementId,
  AgreementTerms,
  AgreementVersion,
  AgreementVersionId,
  HouseholdAgreement,
} from "@home-os/core/agreements";
import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

const id = (last: string) =>
  new Uuid(`00000000-0000-4000-8000-00000000000${last}`);
const membershipId = (last: string) =>
  new HouseholdMembershipId(id(last).toString());
const applicationUserId = (last: string) =>
  new ApplicationUserId(id(last).toString());
const agreementId = (last: string) => new AgreementId(id(last).toString());
const versionId = (last: string) => new AgreementVersionId(id(last).toString());
const householdId = (last: string) => new HouseholdId(id(last).toString());
const at = new Date("2026-12-23T12:00:00.000Z");

describe("AgreementTerms", () => {
  it("accepts canonical positive basis points that total exactly 10000", () => {
    const terms = new AgreementTerms([
      {
        membershipId: membershipId("1"),
        applicationUserId: applicationUserId("3"),
        weightBasisPoints: 6250,
      },
      {
        membershipId: membershipId("2"),
        applicationUserId: applicationUserId("4"),
        weightBasisPoints: 3750,
      },
    ]);

    expect(terms.toJSON()).toMatchObject({
      policy: "proportional-explicit-weights",
      scale: "basis-points",
      participants: [{ weightBasisPoints: 6250 }, { weightBasisPoints: 3750 }],
    });
  });

  it.each([
    [0, 10_000],
    [5_000, 4_999],
    [1.5, 9_998.5],
  ])("rejects invalid weights %s/%s", (first, second) => {
    expect(
      () =>
        new AgreementTerms([
          {
            membershipId: membershipId("1"),
            applicationUserId: applicationUserId("3"),
            weightBasisPoints: first,
          },
          {
            membershipId: membershipId("2"),
            applicationUserId: applicationUserId("4"),
            weightBasisPoints: second,
          },
        ]),
    ).toThrow();
  });

  it("uses semantic value equality independent of participant input order", () => {
    const participants = [
      {
        membershipId: membershipId("1"),
        applicationUserId: applicationUserId("3"),
        weightBasisPoints: 6000,
      },
      {
        membershipId: membershipId("2"),
        applicationUserId: applicationUserId("4"),
        weightBasisPoints: 4000,
      },
    ];

    expect(
      new AgreementTerms(participants).equals(
        new AgreementTerms([...participants].reverse()),
      ),
    ).toBe(true);
  });

  it("protects participant identity values and canonical terms state", () => {
    const firstMembershipId = membershipId("1");
    const currentUserId = applicationUserId("3");
    const terms = new AgreementTerms([
      {
        membershipId: firstMembershipId,
        applicationUserId: currentUserId,
        weightBasisPoints: 5000,
      },
      {
        membershipId: membershipId("2"),
        applicationUserId: applicationUserId("4"),
        weightBasisPoints: 5000,
      },
    ]);

    expect(() => Object.assign(firstMembershipId, { id: "invalid" })).toThrow(
      TypeError,
    );
    expect(terms.participants[0]?.membershipId.toString()).toBe(
      id("1").toString(),
    );
    expect(terms.participants[0]?.applicationUserId.equals(currentUserId)).toBe(
      true,
    );
  });

  it("rejects duplicate membership periods and a participant count below two", () => {
    const row = {
      membershipId: membershipId("1"),
      applicationUserId: applicationUserId("3"),
      weightBasisPoints: 5000,
    };
    expect(
      () => new AgreementTerms([row, { ...row, weightBasisPoints: 5000 }]),
    ).toThrow(/unique/);
    expect(() => new AgreementTerms([row])).toThrow(/at least two/);
  });

  it("rejects duplicate account identities even when membership periods differ", () => {
    expect(
      () =>
        new AgreementTerms([
          {
            membershipId: membershipId("1"),
            applicationUserId: applicationUserId("3"),
            weightBasisPoints: 5000,
          },
          {
            membershipId: membershipId("2"),
            applicationUserId: applicationUserId("3"),
            weightBasisPoints: 5000,
          },
        ]),
    ).toThrow(/unique accounts/);
  });

  it("creates the initial proposal when there is no active version", () => {
    const aggregate = HouseholdAgreement.create(
      agreementId("7"),
      householdId("6"),
    );
    const terms = new AgreementTerms([
      {
        membershipId: membershipId("1"),
        applicationUserId: applicationUserId("3"),
        weightBasisPoints: 5000,
      },
      {
        membershipId: membershipId("2"),
        applicationUserId: applicationUserId("4"),
        weightBasisPoints: 5000,
      },
    ]);
    const proposal = aggregate.propose({
      versionId: versionId("5"),
      proposedByUserId: applicationUserId("3"),
      terms,
      at,
      expectedActiveVersionId: null,
    });
    expect(proposal.ok).toBe(true);
    if (proposal.ok) {
      expect(proposal.version.state).toBe("proposed");
      expect(
        proposal.version.proposedByUserId.equals(applicationUserId("3")),
      ).toBe(true);
      expect(
        proposal.version.consents.every(
          (consent) => consent.decision === "pending",
        ),
      ).toBe(true);
    }
  });

  it("keeps the submitted terms unchanged while recording consent separately", () => {
    const terms = new AgreementTerms([
      {
        membershipId: membershipId("2"),
        applicationUserId: applicationUserId("4"),
        weightBasisPoints: 4000,
      },
      {
        membershipId: membershipId("1"),
        applicationUserId: applicationUserId("3"),
        weightBasisPoints: 6000,
      },
    ]);
    const draft = AgreementVersion.draft({
      id: versionId("5"),
      agreementId: agreementId("7"),
      householdId: householdId("6"),
      sequence: 1,
      proposedByUserId: applicationUserId("3"),
      proposedAt: at,
      terms,
    }).submit(at);

    expect(terms.participants[0]?.membershipId.toString()).toBe(
      id("1").toString(),
    );
    const firstDecision = draft.decide({
      membershipId: membershipId("1"),
      decision: "confirm",
      at: new Date(at.getTime() + 1000),
    });
    expect(firstDecision.ok).toBe(true);
    if (!firstDecision.ok) return;
    expect(firstDecision.version.terms).toBe(terms);
    expect(firstDecision.version.consents[0]?.decision).toBe("confirmed");
    expect(firstDecision.version.state).toBe("proposed");

    const finalDecision = firstDecision.version.decide({
      membershipId: membershipId("2"),
      decision: "confirm",
      at: new Date(at.getTime() + 2000),
    });
    expect(finalDecision.ok && finalDecision.version.state).toBe("active");
    const rejectedAt = new Date("2026-12-23T14:00:00.000Z");
    const rejected = draft.decide({
      membershipId: membershipId("1"),
      decision: "reject",
      at: rejectedAt,
    });
    expect(rejected.ok).toBe(true);
    if (rejected.ok) {
      rejectedAt.setUTCFullYear(2020);
      rejected.version.terminalAt?.setUTCFullYear(2021);
      rejected.version.consents[0]?.decidedAt?.setUTCFullYear(2022);
      expect(rejected.version.terminalAt?.toISOString()).toBe(
        "2026-12-23T14:00:00.000Z",
      );
      expect(rejected.version.consents[0]?.decidedAt?.toISOString()).toBe(
        "2026-12-23T14:00:00.000Z",
      );
    }

    if (finalDecision.ok) expect(finalDecision.version.terms).toBe(terms);
    expect(terms.toJSON()).toMatchObject({
      participants: [{ weightBasisPoints: 6000 }, { weightBasisPoints: 4000 }],
    });
  });
});

describe("HouseholdAgreement version", () => {
  it("requires unanimous confirmation for activation and preserves effective boundaries", () => {
    const scenario = new DomainTestScenario(at);
    const agreement = scenario.activeAgreement();
    const active = agreement.currentVersion;
    if (!active) throw new Error("Scenario did not activate its agreement");
    expect(active.effectiveFrom).toEqual(at);
    expect(active.effectiveUntil).toBeNull();
    expect(() =>
      AgreementVersion.reconstitute({
        id: active.id,
        agreementId: active.agreementId,
        householdId: active.householdId,
        sequence: 1,
        state: "active",
        proposedByUserId: active.proposedByUserId,
        proposedAt: at,
        terms: active.terms,
        effectiveFrom: at,
      }),
    ).toThrow(/unanimous/);
    expect(agreement.currentVersion).toBe(active);
    expect(agreement.versions).toHaveLength(1);

    const blockedAt = new Date("2026-12-23T13:00:00.000Z");
    const blocked = HouseholdAgreement.reconstitute({
      id: new AgreementId(scenario.uuid().toString()),
      householdId: active.householdId,
      versions: [],
      blocked: true,
      blockedAt,
    });
    let gap = HouseholdAgreement.reconstitute({
      id: agreement.id,
      householdId: agreement.householdId,
      versions: [active],
      blocked: true,
      blockedAt,
    });
    const replacement = gap.propose({
      versionId: versionId("9"),
      proposedByUserId: active.proposedByUserId,
      terms: active.terms,
      expectedActiveVersionId: active.id,
      at: blockedAt,
    });
    if (!replacement.ok) throw new Error(replacement.error);
    gap = replacement.agreement;
    for (const person of active.terms.participants) {
      const result = gap.decide({
        versionId: replacement.version.id,
        membershipId: person.membershipId,
        decision: "confirm",
        at: new Date(blockedAt.getTime() + 1000),
      });
      if (!result.ok) throw new Error(result.error);
      gap = result.agreement;
    }
    expect.soft(gap).toMatchObject({ blocked: false, blockedAt: null });
    expect
      .soft(gap.versions.find((v) => v.id.equals(active.id))?.effectiveUntil)
      .toEqual(blockedAt);
    expect
      .soft(() =>
        AgreementVersion.reconstitute({
          id: active.id,
          agreementId: agreement.id,
          householdId: agreement.householdId,
          sequence: 1,
          state: "withdrawn",
          proposedByUserId: active.proposedByUserId,
          proposedAt: at,
          terms: active.terms,
          terminalAt: blockedAt,
          consents: active.consents,
        }),
      )
      .toThrow();
    blockedAt.setUTCFullYear(2020);
    blocked.blockedAt?.setUTCFullYear(2021);
    expect(blocked.blockedAt?.toISOString()).toBe("2026-12-23T13:00:00.000Z");
  });

  it("rejects corrupt lifecycle, duplicate consent evidence and mismatched Household history", () => {
    const scenario = new DomainTestScenario(at);
    const agreement = scenario.proposedAgreement();
    const pending = agreement.pendingVersion;
    if (!pending) throw new Error("Scenario did not create a pending version");
    expect(() =>
      AgreementVersion.reconstitute({
        id: pending.id,
        agreementId: pending.agreementId,
        householdId: pending.householdId,
        sequence: pending.sequence,
        state: "unknown" as never,
        proposedByUserId: pending.proposedByUserId,
        proposedAt: pending.proposedAt,
        terms: pending.terms,
      }),
    ).toThrow(/state/);
    const first = pending.terms.participants[0];
    if (!first) throw new Error("Scenario has no first participant");
    expect(() =>
      AgreementVersion.reconstitute({
        id: pending.id,
        agreementId: pending.agreementId,
        householdId: pending.householdId,
        sequence: pending.sequence,
        state: "proposed",
        proposedByUserId: pending.proposedByUserId,
        proposedAt: pending.proposedAt,
        terms: pending.terms,
        consents: [
          {
            membershipId: first.membershipId,
            decision: "pending",
            decidedAt: null,
          },
          {
            membershipId: first.membershipId,
            decision: "pending",
            decidedAt: null,
          },
        ],
      }),
    ).toThrow(/Consent/);
    expect(() =>
      HouseholdAgreement.reconstitute({
        id: agreement.id,
        householdId: householdId("9"),
        versions: agreement.versions,
      }),
    ).toThrow(/Household/);
    const rejected = agreement.decide({
      versionId: pending.id,
      membershipId: first.membershipId,
      decision: "reject",
      at: new Date(at.getTime() + 60_000),
    });
    if (!rejected.ok) throw new Error("Scenario rejection failed");
    expect(() =>
      AgreementVersion.reconstitute({
        id: rejected.version.id,
        agreementId: rejected.version.agreementId,
        householdId: rejected.version.householdId,
        sequence: rejected.version.sequence,
        state: "rejected",
        proposedByUserId: rejected.version.proposedByUserId,
        proposedAt: rejected.version.proposedAt,
        terms: rejected.version.terms,
        terminalAt: new Date(at.getTime() + 120_000),
        consents: rejected.version.consents,
      }),
    ).toThrow(/terminal evidence/);
    expect(() =>
      AgreementVersion.reconstitute({
        id: pending.id,
        agreementId: pending.agreementId,
        householdId: pending.householdId,
        sequence: pending.sequence,
        state: "withdrawn",
        proposedByUserId: pending.proposedByUserId,
        proposedAt: pending.proposedAt,
        terms: pending.terms,
        terminalAt: new Date(at.getTime() - 1),
      }),
    ).toThrow(/precedes proposal/);
  });
});
