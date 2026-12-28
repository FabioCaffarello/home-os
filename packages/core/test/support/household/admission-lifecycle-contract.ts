import type {
  HouseholdAdmissionCommandRepositories,
  HouseholdId,
  HouseholdInvitation,
  HouseholdMembershipId,
} from "@home-os/core/household";
import {
  ClaimHouseholdInvitation,
  DecideAdmissionRequest,
  type InvitationCodeService,
  IssueHouseholdInvitation,
  RevokeHouseholdInvitation,
  WithdrawAdmissionRequest,
} from "@home-os/core/household";
import type {
  ApplicationUserId,
  AuthenticatedPrincipal,
} from "@home-os/core/identity";
import { type UnitOfWork, Uuid } from "@home-os/kernel";
import { expect } from "vitest";

export async function runAdmissionLifecycleContract(input: {
  unitOfWork: UnitOfWork<HouseholdAdmissionCommandRepositories>;
  codes: InvitationCodeService;
  administrator: AuthenticatedPrincipal;
  applicant: AuthenticatedPrincipal;
  householdId: HouseholdId;
  requestKey: Uuid;
  createId: () => string;
  now: () => Date;
  membershipCount: () => Promise<number>;
  membershipId: () => Promise<HouseholdMembershipId | null>;
  membershipCountFor: (userId: ApplicationUserId) => Promise<number>;
  createApplicant: () => Promise<AuthenticatedPrincipal>;
  readInvitation: (
    id: HouseholdInvitation["id"],
  ) => Promise<HouseholdInvitation | null>;
}) {
  const issuer = new IssueHouseholdInvitation(
    input.unitOfWork,
    input.codes,
    input.createId,
    input.now,
  );
  const first = await issuer.execute({
    principal: input.administrator,
    householdId: input.householdId,
    requestKey: input.requestKey,
  });
  expect(first.ok && first.value.code).toBeTruthy();
  if (!first.ok || !first.value.code) throw new Error("Contract issue failed");

  const replay = await issuer.execute({
    principal: input.administrator,
    householdId: input.householdId,
    requestKey: input.requestKey,
  });
  expect(replay).toMatchObject({
    ok: true,
    value: {
      invitation: { id: first.value.invitation.id },
      replayed: true,
      code: null,
    },
  });
  await expect(
    new DecideAdmissionRequest(
      input.unitOfWork,
      input.createId,
      input.now,
    ).execute({
      principal: input.administrator,
      invitationId: new Uuid(input.createId()),
      decision: "approved",
    }),
  ).resolves.toEqual({ ok: false, error: "not-authorized" });

  const claimed = await new ClaimHouseholdInvitation(
    input.unitOfWork,
    input.codes,
    input.now,
  ).execute({ principal: input.applicant, code: first.value.code });
  expect(claimed.ok && claimed.value.requestLifecycle).toBe("pending");
  expect(await input.membershipCount()).toBe(0);
  await expect(
    new ClaimHouseholdInvitation(
      input.unitOfWork,
      input.codes,
      input.now,
    ).execute({ principal: input.applicant, code: first.value.code }),
  ).resolves.toEqual({ ok: false, error: "unavailable" });

  const outsider = await input.createApplicant();
  const decisionFacts = (actorUserId: ApplicationUserId) =>
    input.unitOfWork.run(async ({ admissions }) => ({
      kind: "rollback" as const,
      value: await admissions.lockForDecision({
        actorUserId,
        invitationId: first.value.invitation.id,
      }),
    }));
  await expect(decisionFacts(outsider.userId)).resolves.toMatchObject({
    actorActive: true,
    applicantActive: false,
    invitation: null,
    applicantMemberships: [],
  });
  await expect(decisionFacts(input.applicant.userId)).resolves.toMatchObject({
    invitation: { id: first.value.invitation.id },
    applicantMemberships: [],
  });

  const decision = new DecideAdmissionRequest(
    input.unitOfWork,
    input.createId,
    input.now,
  );
  await expect(
    decision.execute({
      principal: input.administrator,
      invitationId: first.value.invitation.id,
      decision: "approved",
    }),
  ).resolves.toEqual({ ok: true, value: { status: "approved" } });
  expect(await input.membershipCount()).toBe(1);
  await expect(
    decisionFacts(input.administrator.userId),
  ).resolves.toMatchObject({
    invitation: { state: "approved" },
    applicantMemberships: [],
  });
  const persistedInvitation = await input.readInvitation(
    first.value.invitation.id,
  );
  expect(persistedInvitation?.state).toBe("approved");
  expect(persistedInvitation?.claimantId?.equals(input.applicant.userId)).toBe(
    true,
  );
  expect(persistedInvitation?.decidedAt).toEqual(input.now());
  expect(
    persistedInvitation?.decidedBy?.equals(input.administrator.userId),
  ).toBe(true);
  const createdMembershipId = await input.membershipId();
  expect(createdMembershipId).not.toBeNull();
  if (!persistedInvitation || !createdMembershipId)
    throw new Error("Contract could not reload accepted state");
  const staleWrite = await input.unitOfWork.run(async ({ admissions }) => ({
    kind: "commit" as const,
    value: await admissions.persistDecision({
      actorUserId: input.administrator.userId,
      invitation: persistedInvitation,
      expectedState: "claimed",
      createdMembershipId,
    }),
  }));
  expect(staleWrite).toBe(false);
  await expect(
    decision.execute({
      principal: input.administrator,
      invitationId: first.value.invitation.id,
      decision: "rejected",
    }),
  ).resolves.toEqual({ ok: false, error: "terminal" });
  expect(await input.membershipCount()).toBe(1);
  await expect(
    decision.execute({
      principal: input.administrator,
      invitationId: first.value.invitation.id,
      decision: "approved",
    }),
  ).resolves.toEqual({ ok: true, value: { status: "approved" } });
  expect(await input.membershipCount()).toBe(1);

  const revokedApplicant = await input.createApplicant();
  const issuedForRevocation = await issuer.execute({
    principal: input.administrator,
    householdId: input.householdId,
    requestKey: new Uuid(input.createId()),
  });
  expect(issuedForRevocation.ok && issuedForRevocation.value.code).toBeTruthy();
  if (!issuedForRevocation.ok) throw new Error("Revocation issue failed");
  const revocationBefore = issuedForRevocation.value.invitation;
  const revocation = await new RevokeHouseholdInvitation(
    input.unitOfWork,
    input.now,
  ).execute({
    principal: input.administrator,
    invitationId: revocationBefore.id,
  });
  expect(revocation).toEqual({ ok: true, value: { status: "revoked" } });
  const revoked = await input.readInvitation(revocationBefore.id);
  expect(revoked?.id.equals(revocationBefore.id)).toBe(true);
  expect(revoked?.state).toBe("revoked");
  expect(revoked?.issuerId.equals(revocationBefore.issuerId)).toBe(true);
  expect(revoked?.secretDigest.equals(revocationBefore.secretDigest)).toBe(
    true,
  );
  expect(revoked?.issuedAt).toEqual(revocationBefore.issuedAt);
  expect(revoked?.expiresAt).toEqual(revocationBefore.expiresAt);
  expect(revoked?.claimantId).toBeNull();
  expect(await input.membershipCountFor(revokedApplicant.userId)).toBe(0);
  if (!revoked) throw new Error("Revocation state could not be reloaded");
  await expect(
    new ClaimHouseholdInvitation(
      input.unitOfWork,
      input.codes,
      input.now,
    ).execute({
      principal: revokedApplicant,
      code: issuedForRevocation.value.code ?? "",
    }),
  ).resolves.toEqual({ ok: false, error: "unavailable" });
  await expect(
    input.unitOfWork.run(async ({ admissions }) => ({
      kind: "commit" as const,
      value: await admissions.persistTransition({
        actorUserId: input.administrator.userId,
        invitation: revoked,
        expectedState: "issued",
        now: input.now(),
      }),
    })),
  ).resolves.toBe(false);

  const rejectedApplicant = await input.createApplicant();
  const rejectedIssue = await issuer.execute({
    principal: input.administrator,
    householdId: input.householdId,
    requestKey: new Uuid(input.createId()),
  });
  if (!rejectedIssue.ok || !rejectedIssue.value.code)
    throw new Error("Rejection issue failed");
  const rejectionClaim = await new ClaimHouseholdInvitation(
    input.unitOfWork,
    input.codes,
    input.now,
  ).execute({
    principal: rejectedApplicant,
    code: rejectedIssue.value.code,
  });
  await expect(Promise.resolve(rejectionClaim)).resolves.toMatchObject({
    ok: true,
    value: { requestLifecycle: "pending" },
  });
  await expect(
    decision.execute({
      principal: input.administrator,
      invitationId: rejectedIssue.value.invitation.id,
      decision: "rejected",
    }),
  ).resolves.toEqual({ ok: true, value: { status: "rejected" } });
  const rejected = await input.readInvitation(
    rejectedIssue.value.invitation.id,
  );
  expect(rejected?.id.equals(rejectedIssue.value.invitation.id)).toBe(true);
  expect(rejected?.state).toBe("rejected");
  expect(rejected?.claimantId?.equals(rejectedApplicant.userId)).toBe(true);
  expect(rejected?.claimedAt).toEqual(
    rejectionClaim.ok ? rejectionClaim.value.claimedAt : null,
  );
  expect(rejected?.decidedAt).toEqual(input.now());
  expect(rejected?.decidedBy?.equals(input.administrator.userId)).toBe(true);
  expect(rejected?.issuedAt).toEqual(rejectedIssue.value.invitation.issuedAt);
  expect(rejected?.expiresAt).toEqual(rejectedIssue.value.invitation.expiresAt);
  expect(await input.membershipCountFor(rejectedApplicant.userId)).toBe(0);
  if (!rejected) throw new Error("Rejection state could not be reloaded");
  await expect(
    decision.execute({
      principal: input.administrator,
      invitationId: rejected.id,
      decision: "approved",
    }),
  ).resolves.toEqual({ ok: false, error: "terminal" });
  await expect(
    input.unitOfWork.run(async ({ admissions }) => ({
      kind: "commit" as const,
      value: await admissions.persistDecision({
        actorUserId: input.administrator.userId,
        invitation: rejected,
        expectedState: "claimed",
        createdMembershipId: null,
      }),
    })),
  ).resolves.toBe(false);

  const withdrawnApplicant = await input.createApplicant();
  const withdrawnIssue = await issuer.execute({
    principal: input.administrator,
    householdId: input.householdId,
    requestKey: new Uuid(input.createId()),
  });
  if (!withdrawnIssue.ok || !withdrawnIssue.value.code)
    throw new Error("Withdrawal issue failed");
  const withdrawalClaim = await new ClaimHouseholdInvitation(
    input.unitOfWork,
    input.codes,
    input.now,
  ).execute({
    principal: withdrawnApplicant,
    code: withdrawnIssue.value.code,
  });
  expect(withdrawalClaim.ok).toBe(true);
  await expect(
    new WithdrawAdmissionRequest(input.unitOfWork, input.now).execute({
      principal: withdrawnApplicant,
      invitationId: withdrawnIssue.value.invitation.id,
    }),
  ).resolves.toEqual({ ok: true, value: { status: "withdrawn" } });
  const withdrawn = await input.readInvitation(
    withdrawnIssue.value.invitation.id,
  );
  expect(withdrawn?.id.equals(withdrawnIssue.value.invitation.id)).toBe(true);
  expect(withdrawn?.state).toBe("withdrawn");
  expect(withdrawn?.claimantId?.equals(withdrawnApplicant.userId)).toBe(true);
  expect(withdrawn?.claimedAt).toEqual(
    withdrawalClaim.ok ? withdrawalClaim.value.claimedAt : null,
  );
  expect(withdrawn?.decidedAt).toBeNull();
  expect(withdrawn?.decidedBy).toBeNull();
  expect(withdrawn?.issuedAt).toEqual(withdrawnIssue.value.invitation.issuedAt);
  expect(withdrawn?.expiresAt).toEqual(
    withdrawnIssue.value.invitation.expiresAt,
  );
  expect(await input.membershipCountFor(withdrawnApplicant.userId)).toBe(0);
  if (!withdrawn) throw new Error("Withdrawal state could not be reloaded");
  await expect(
    decision.execute({
      principal: input.administrator,
      invitationId: withdrawn.id,
      decision: "approved",
    }),
  ).resolves.toEqual({ ok: false, error: "terminal" });
  await expect(
    input.unitOfWork.run(async ({ admissions }) => ({
      kind: "commit" as const,
      value: await admissions.persistTransition({
        actorUserId: withdrawnApplicant.userId,
        invitation: withdrawn,
        expectedState: "claimed",
        now: input.now(),
      }),
    })),
  ).resolves.toBe(false);
}
