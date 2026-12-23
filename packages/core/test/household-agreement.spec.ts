import { describe, expect, it } from "vitest";
import { Uuid } from "@home-os/kernel";
import {
  AgreementTerms,
  AgreementVersion,
  HouseholdAgreement,
} from "../src/agreements/household-agreement";

const id = (last: string) =>
  new Uuid(`00000000-0000-4000-8000-00000000000${last}`);
const at = new Date("2026-12-23T12:00:00.000Z");

describe("AgreementTerms", () => {
  it("accepts canonical positive basis points that total exactly 10000", () => {
    const terms = new AgreementTerms([
      {
        membershipId: id("1"),
        applicationUserId: id("3"),
        weightBasisPoints: 6250,
      },
      {
        membershipId: id("2"),
        applicationUserId: id("4"),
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
            applicationUserId: id("3"),
            weightBasisPoints: first,
          },
          {
            membershipId: id("2"),
            applicationUserId: id("4"),
            weightBasisPoints: second,
          },
        ]),
    ).toThrow();
  });

  it("rejects duplicate membership periods and a participant count below two", () => {
    const row = {
      membershipId: id("1"),
      applicationUserId: id("3"),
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
        applicationUserId: id("4"),
        weightBasisPoints: 4000,
      },
      {
        membershipId: id("1"),
        applicationUserId: id("3"),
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
    if (finalDecision.ok) expect(finalDecision.version.terms).toBe(terms);
    expect(terms.toJSON()).toMatchObject({
      participants: [{ weightBasisPoints: 6000 }, { weightBasisPoints: 4000 }],
    });
  });
});

describe("HouseholdAgreement version", () => {
  it("requires unanimous confirmation for activation and preserves effective boundaries", () => {
    const terms = new AgreementTerms([
      {
        membershipId: id("1"),
        applicationUserId: id("3"),
        weightBasisPoints: 5000,
      },
      {
        membershipId: id("2"),
        applicationUserId: id("4"),
        weightBasisPoints: 5000,
      },
    ]);

    const active = new AgreementVersion(
      id("5"),
      id("7"),
      id("6"),
      1,
      "active",
      id("3"),
      at,
      terms,
      at,
      null,
      null,
      [
        { membershipId: id("1"), decision: "confirmed", decidedAt: at },
        { membershipId: id("2"), decision: "confirmed", decidedAt: at },
      ],
    );
    expect(active.effectiveFrom).toEqual(at);
    expect(active.effectiveUntil).toBeNull();
    expect(
      () =>
        new AgreementVersion(
          id("5"),
          id("7"),
          id("6"),
          1,
          "active",
          id("3"),
          at,
          terms,
          at,
        ),
    ).toThrow(/unanimous/);
    const agreement = new HouseholdAgreement(
      id("7"),
      id("6"),
      [active],
      false,
      null,
    );
    expect(agreement.currentVersion).toBe(active);
    expect(agreement.versions).toHaveLength(1);
  });
});
