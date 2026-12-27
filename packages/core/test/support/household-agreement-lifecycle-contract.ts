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
  read(actorId: Uuid): Promise<HouseholdAgreement | null>;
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
  const active = await input.driver.read(actorId);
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
  const afterRejection = await input.driver.read(actorId);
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
  const final = await input.driver.read(actorId);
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
}
