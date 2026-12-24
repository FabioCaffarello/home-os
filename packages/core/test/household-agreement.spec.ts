import {
  AgreementTerms,
  AgreementVersion,
  HouseholdAgreement,
} from "@home-os/core/agreements";
import { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

const id = (last: string) =>
  new Uuid(`00000000-0000-4000-8000-00000000000${last}`);
const at = new Date("2026-12-23T12:00:00.000Z");

describe("AgreementTerms", () => {
  it("accepts canonical positive basis points that total exactly 10000", () => {
    const terms = new AgreementTerms([
      {
        membershipId: id("1"),
        applicationUserId: new ApplicationUserId(id("3").toString()),
        weightBasisPoints: 6250,
      },
      {
        membershipId: id("2"),
        applicationUserId: new ApplicationUserId(id("4").toString()),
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
            membershipId: id("1"),
            applicationUserId: new ApplicationUserId(id("3").toString()),
            weightBasisPoints: first,
          },
          {
            membershipId: id("2"),
            applicationUserId: new ApplicationUserId(id("4").toString()),
            weightBasisPoints: second,
          },
        ]),
    ).toThrow();
  });

  it("uses semantic value equality independent of participant input order", () => {
    const participants = [
      {
        membershipId: id("1"),
        applicationUserId: new ApplicationUserId(id("3").toString()),
        weightBasisPoints: 6000,
      },
      {
        membershipId: id("2"),
        applicationUserId: new ApplicationUserId(id("4").toString()),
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
    const firstMembershipId = id("1");
    const currentUserId = new ApplicationUserId(id("3").toString());
    const terms = new AgreementTerms([
      {
        membershipId: firstMembershipId,
        applicationUserId: currentUserId,
        weightBasisPoints: 5000,
      },
      {
        membershipId: id("2"),
        applicationUserId: new ApplicationUserId(id("4").toString()),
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
      membershipId: id("1"),
      applicationUserId: new ApplicationUserId(id("3").toString()),
      weightBasisPoints: 5000,
    };
    expect(
      () => new AgreementTerms([row, { ...row, weightBasisPoints: 5000 }]),
    ).toThrow(/unique/);
    expect(() => new AgreementTerms([row])).toThrow(/at least two/);
  });

  it("keeps the submitted terms unchanged while recording consent separately", () => {
    const terms = new AgreementTerms([
      {
        membershipId: id("2"),
        applicationUserId: new ApplicationUserId(id("4").toString()),
        weightBasisPoints: 4000,
      },
      {
        membershipId: id("1"),
        applicationUserId: new ApplicationUserId(id("3").toString()),
        weightBasisPoints: 6000,
      },
    ]);
    const draft = new AgreementVersion(
      id("5"),
      id("7"),
      id("6"),
      1,
      "draft",
      id("3"),
      at,
      terms,
    ).submit(at);

    expect(terms.participants[0]?.membershipId.toString()).toBe(
      id("1").toString(),
    );
    const firstDecision = draft.decide({
      membershipId: id("1"),
      decision: "confirm",
      at: new Date(at.getTime() + 1000),
    });
    expect(firstDecision.ok).toBe(true);
    if (!firstDecision.ok) return;
    expect(firstDecision.version.terms).toBe(terms);
    expect(firstDecision.version.consents[0]?.decision).toBe("confirmed");
    expect(firstDecision.version.state).toBe("proposed");

    const finalDecision = firstDecision.version.decide({
      membershipId: id("2"),
      decision: "confirm",
      at: new Date(at.getTime() + 2000),
    });
    expect(finalDecision.ok && finalDecision.version.state).toBe("active");
    const rejectedAt = new Date("2026-12-23T14:00:00.000Z");
    const rejected = draft.decide({
      membershipId: id("1"),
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
    expect(
      () =>
        new AgreementVersion(
          active.id,
          active.agreementId,
          active.householdId,
          1,
          "active",
          active.proposedByUserId,
          at,
          active.terms,
          at,
        ),
    ).toThrow(/unanimous/);
    expect(agreement.currentVersion).toBe(active);
    expect(agreement.versions).toHaveLength(1);

    const blockedAt = new Date("2026-12-23T13:00:00.000Z");
    const blocked = new HouseholdAgreement(
      scenario.uuid(),
      active.householdId,
      [],
      true,
      blockedAt,
    );
    blockedAt.setUTCFullYear(2020);
    blocked.blockedAt?.setUTCFullYear(2021);
    expect(blocked.blockedAt?.toISOString()).toBe("2026-12-23T13:00:00.000Z");
  });
});
