import type {
  HouseholdId,
  HouseholdMembershipId,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { expect } from "vitest";
import type {
  AgreementVersion,
  HouseholdAgreement,
} from "../../src/agreements/domain/household-agreement";

export type AgreementLifecycleContractDriver = {
  propose(input: {
    actorId: Uuid;
    householdId: Uuid;
    agreementId: Uuid;
    versionId: Uuid;
    expectedActiveVersionId: Uuid | null;
    participants: Array<{ membershipId: Uuid; weightBasisPoints: number }>;
    now: Date;
  }): Promise<
    { ok: true; value: AgreementVersion } | { ok: false; error: string }
  >;
  decide(input: {
    actorId: Uuid;
    versionId: Uuid;
    decision: "confirm" | "reject";
    now: Date;
  }): Promise<
    | {
        ok: true;
        value: {
          version: AgreementVersion;
          activated: boolean;
          replayed: boolean;
        };
      }
    | { ok: false; error: string }
  >;
  withdraw(input: {
    actorId: Uuid;
    versionId: Uuid;
    now: Date;
  }): Promise<
    { ok: true; value: AgreementVersion } | { ok: false; error: string }
  >;
  /** State inspection only. Query authorization is tested separately. */
  inspect(actorId: Uuid): Promise<HouseholdAgreement | null>;
  persistStaleWithdrawal(input: {
    actorId: ApplicationUserId;
    membershipId: HouseholdMembershipId;
    expectedVersion: AgreementVersion;
    agreement: HouseholdAgreement;
  }): Promise<boolean>;
  persistStaleDecision(input: {
    actorId: ApplicationUserId;
    expectedVersion: AgreementVersion;
    agreement: HouseholdAgreement;
  }): Promise<boolean>;
};

/** Common accepted lifecycle behavior run against memory and PostgreSQL adapters. */
export async function runHouseholdAgreementLifecycleContract(input: {
  driver: AgreementLifecycleContractDriver;
  actorId: ApplicationUserId;
  peerId: ApplicationUserId;
  thirdId: Uuid;
  thirdMembership: Uuid;
  readmit(end: Date, start: Date): Promise<Uuid>;
  householdId: HouseholdId;
  actorMembershipId: HouseholdMembershipId;
  peerMembershipId: HouseholdMembershipId;
  agreementId: Uuid;
  versionId: () => Uuid;
  now: () => Date;
  expectedActiveVersionId?: Uuid | null;
}) {
  const actorId = new Uuid(input.actorId.toString());
  const peerId = new Uuid(input.peerId.toString());
  const householdId = new Uuid(input.householdId.toString());
  const actorMembershipId = new Uuid(input.actorMembershipId.toString());
  const peerMembershipId = new Uuid(input.peerMembershipId.toString());
  const participants = [
    { membershipId: actorMembershipId, weightBasisPoints: 6000 },
    { membershipId: peerMembershipId, weightBasisPoints: 4000 },
  ];
  const initialId = input.versionId();
  const proposed = await input.driver.propose({
    actorId,
    householdId,
    agreementId: input.agreementId,
    versionId: initialId,
    expectedActiveVersionId: input.expectedActiveVersionId ?? null,
    participants,
    now: input.now(),
  });
  expect(proposed.ok && proposed.value.id.toString()).toBe(
    initialId.toString(),
  );
  expect(proposed.ok && proposed.value.state).toBe("proposed");
  if (!proposed.ok) throw new Error("Shared Agreement proposal failed");
  const originalProposedVersion = proposed.value;
  const partial = await input.driver.decide({
    actorId: peerId,
    versionId: initialId,
    decision: "confirm",
    now: input.now(),
  });
  expect(partial.ok && partial.value.activated).toBe(false);
  const activation = await input.driver.decide({
    actorId,
    versionId: initialId,
    decision: "confirm",
    now: input.now(),
  });
  expect(activation.ok && activation.value.activated).toBe(true);
  const active = await input.driver.inspect(actorId);
  const activeVersion = active?.versions.find(
    (item) => item.id.toString() === initialId.toString(),
  );
  expect(activeVersion?.state).toBe("active");
  expect(activeVersion?.consents.map((item) => item.decision)).toEqual([
    "confirmed",
    "confirmed",
  ]);
  expect(activeVersion?.consents.every((item) => item.decidedAt !== null)).toBe(
    true,
  );
  if (!active)
    throw new Error("Shared Agreement activation was not reconstituted");
  await expect(
    input.driver.persistStaleDecision({
      actorId: input.actorId,
      expectedVersion: originalProposedVersion,
      agreement: active,
    }),
  ).resolves.toBe(false);
  await expect(
    input.driver.decide({
      actorId,
      versionId: input.versionId(),
      decision: "confirm",
      now: input.now(),
    }),
  ).resolves.toMatchObject({ ok: false, error: "not-authorized" });

  const rejectedId = input.versionId();
  const rejectedProposal = await input.driver.propose({
    actorId,
    householdId,
    agreementId: input.agreementId,
    versionId: rejectedId,
    expectedActiveVersionId: initialId,
    participants,
    now: input.now(),
  });
  expect(rejectedProposal.ok).toBe(true);
  const rejectionAt = input.now();
  const rejection = await input.driver.decide({
    actorId: peerId,
    versionId: rejectedId,
    decision: "reject",
    now: rejectionAt,
  });
  expect(rejection.ok && rejection.value.version.state).toBe("rejected");
  const afterRejection = await input.driver.inspect(actorId);
  expect(afterRejection?.currentVersion?.id.toString()).toBe(
    initialId.toString(),
  );
  const rejectedVersion = afterRejection?.versions.find(
    (item) => item.id.toString() === rejectedId.toString(),
  );
  expect(rejectedVersion?.proposedByUserId.toString()).toBe(
    input.actorId.toString(),
  );
  expect(
    rejectedVersion?.consents.find(
      (item) => item.membershipId.toString() === peerMembershipId.toString(),
    ),
  ).toMatchObject({ decision: "rejected", decidedAt: rejectionAt });
  await expect(
    input.driver.decide({
      actorId,
      versionId: rejectedId,
      decision: "confirm",
      now: input.now(),
    }),
  ).resolves.toMatchObject({ ok: false, error: "terminal" });

  const withdrawnId = input.versionId();
  const withdrawalProposal = await input.driver.propose({
    actorId,
    householdId,
    agreementId: input.agreementId,
    versionId: withdrawnId,
    expectedActiveVersionId: initialId,
    participants,
    now: input.now(),
  });
  expect(withdrawalProposal.ok).toBe(true);
  const withdrawal = await input.driver.withdraw({
    actorId: peerId,
    versionId: withdrawnId,
    now: input.now(),
  });
  expect(withdrawal).toMatchObject({ ok: true, value: { state: "withdrawn" } });
  await expect(
    input.driver.withdraw({
      actorId: peerId,
      versionId: withdrawnId,
      now: input.now(),
    }),
  ).resolves.toMatchObject({ ok: true });
  const final = await input.driver.inspect(actorId);
  expect(final?.currentVersion?.id.toString()).toBe(initialId.toString());
  expect(
    final?.versions
      .find((item) => item.id.toString() === withdrawnId.toString())
      ?.proposedByUserId.toString(),
  ).toBe(input.actorId.toString());
  expect(
    final?.versions
      .find((item) => item.id.toString() === withdrawnId.toString())
      ?.terms.participants.map((item) => item.membershipId.toString()),
  ).toEqual(
    expect.arrayContaining([
      actorMembershipId.toString(),
      peerMembershipId.toString(),
    ]),
  );
  if (!final?.currentVersion) throw new Error("Missing initial version");
  const secondId = input.versionId();
  const replacement = {
    actorId,
    householdId,
    agreementId: input.agreementId,
    versionId: secondId,
    expectedActiveVersionId: initialId,
    participants: [
      { membershipId: actorMembershipId, weightBasisPoints: 3000 },
      { membershipId: peerMembershipId, weightBasisPoints: 4000 },
      { membershipId: input.thirdMembership, weightBasisPoints: 3000 },
    ],
    now: input.now(),
  };
  const second = await input.driver.propose(replacement);
  if (!second.ok) throw new Error(second.error);
  expect
    .soft(await input.driver.propose({ ...replacement, participants }))
    .toMatchObject({ ok: false });
  const snapshot = await input.driver.inspect(actorId);
  if (!snapshot) throw new Error("Missing replacement");
  const stale = snapshot.decide({
    versionId: second.value.id,
    membershipId: input.actorMembershipId,
    decision: "confirm",
    at: input.now(),
  });
  if (!stale.ok) throw new Error(stale.error);
  const consent = await input.driver.decide({
    actorId: peerId,
    versionId: secondId,
    decision: "confirm",
    now: input.now(),
  });
  expect(consent).toMatchObject({
    ok: true,
    value: { version: { state: "proposed" } },
  });
  expect
    .soft(
      await input.driver.persistStaleDecision({
        actorId: input.actorId,
        expectedVersion: second.value,
        agreement: stale.agreement,
      }),
    )
    .toBe(false);
  const staleWithdrawal = snapshot.withdraw({
    versionId: second.value.id,
    membershipId: input.actorMembershipId,
    actorId: input.actorId,
    at: input.now(),
  });
  if (!staleWithdrawal.ok) throw new Error(staleWithdrawal.error);
  expect(
    await input.driver.persistStaleWithdrawal({
      actorId: input.actorId,
      membershipId: input.actorMembershipId,
      expectedVersion: second.value,
      agreement: staleWithdrawal.agreement,
    }),
  ).toBe(false);
  await input.driver.decide({
    actorId,
    versionId: secondId,
    decision: "confirm",
    now: input.now(),
  });
  const activationAt = input.now();
  expect(
    await input.driver.decide({
      actorId: input.thirdId,
      versionId: secondId,
      decision: "confirm",
      now: activationAt,
    }),
  ).toMatchObject({ ok: true, value: { activated: true } });
  const history = await input.driver.inspect(actorId);
  expect(history?.currentVersion?.effectiveFrom).toEqual(activationAt);
  expect(
    history?.versions.find((v) => v.id.toString() === initialId.toString()),
  ).toMatchObject({
    state: "superseded",
    effectiveUntil: activationAt,
    terms: final.currentVersion.terms,
    consents: final.currentVersion.consents,
  });
  const end = input.now();
  const newPeriod = await input.readmit(end, input.now());
  expect
    .soft(await input.driver.inspect(actorId))
    .toMatchObject({ blocked: true, blockedAt: end });
  expect(
    await input.driver.decide({
      actorId: input.thirdId,
      versionId: secondId,
      decision: "confirm",
      now: input.now(),
    }),
  ).toMatchObject({ ok: false, error: "membership-ended" });
  const thirdVersion = input.versionId();
  const next = {
    ...replacement,
    versionId: thirdVersion,
    expectedActiveVersionId: secondId,
    participants: replacement.participants.map((p) =>
      p.membershipId.equals(input.thirdMembership)
        ? { ...p, membershipId: newPeriod }
        : p,
    ),
    now: input.now(),
  };
  expect(
    await input.driver.propose({ ...next, actorId: input.thirdId }),
  ).toMatchObject({ ok: false, error: "not-participant" });
  expect(await input.driver.propose(next)).toMatchObject({ ok: true });
  for (const user of [actorId, peerId, input.thirdId]) {
    expect(
      await input.driver.decide({
        actorId: user,
        versionId: thirdVersion,
        decision: "confirm",
        now: input.now(),
      }),
    ).toMatchObject({ ok: true });
  }
  const after = await input.driver.inspect(actorId);
  expect(after).toMatchObject({ blocked: false, blockedAt: null });
  expect(after?.currentVersion?.id.toString()).toBe(thirdVersion.toString());
  expect(
    after?.versions.find((v) => v.id.toString() === secondId.toString()),
  ).toMatchObject({
    state: "superseded",
    effectiveUntil: end,
    terms: history?.currentVersion?.terms,
    consents: history?.currentVersion?.consents,
  });
}
