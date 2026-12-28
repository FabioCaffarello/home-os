import type { HouseholdMembership } from "@home-os/core/household";
import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import type {
  ApplicationUserId,
  AuthenticatedPrincipal,
} from "@home-os/core/identity";
import type { Result, UnitOfWork, Uuid } from "@home-os/kernel";
import { AgreementId } from "../domain/agreement-id";
import { AgreementVersionId } from "../domain/agreement-version-id";
import {
  AgreementTerms,
  type AgreementVersion,
  HouseholdAgreement,
} from "../domain/household-agreement";
import type {
  AgreementDecisionResult,
  AgreementError,
  HouseholdAgreementCommandRepositories,
  HouseholdAgreementRepository,
} from "./household-agreement.repository";

function participantMembership(
  membership: HouseholdMembership | null,
  actorId: ApplicationUserId,
) {
  return membership?.active && membership.applicationUserId.equals(actorId)
    ? membership
    : null;
}

function errorResult(error: AgreementError) {
  return { kind: "rollback" as const, value: { ok: false as const, error } };
}

export class ProposeHouseholdAgreement {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAgreementCommandRepositories>,
    private readonly createId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    agreementId: Uuid;
    versionId?: Uuid;
    expectedActiveVersionId: Uuid | null;
    participants: readonly { membershipId: Uuid; weightBasisPoints: number }[];
  }): Promise<
    Result<
      import("../domain/household-agreement").AgreementVersion,
      AgreementError
    >
  > {
    const householdId = new HouseholdId(input.householdId.toString());
    const agreementId = new AgreementId(input.agreementId.toString());
    const versionId = input.versionId
      ? new AgreementVersionId(input.versionId.toString())
      : new AgreementVersionId(this.createId());
    const expectedActiveVersionId = input.expectedActiveVersionId
      ? new AgreementVersionId(input.expectedActiveVersionId.toString())
      : null;
    try {
      AgreementTerms.validateWeights(
        input.participants.map((participant) => participant.weightBasisPoints),
      );
    } catch {
      return { ok: false, error: "invalid-terms" };
    }
    const participantIds = input.participants.map(
      (participant) =>
        new HouseholdMembershipId(participant.membershipId.toString()),
    );
    if (
      new Set(participantIds.map((id) => id.toString())).size !==
      participantIds.length
    )
      return { ok: false, error: "invalid-terms" };
    return this.unitOfWork.run<Result<AgreementVersion, AgreementError>>(
      async ({ agreements }) => {
        const facts = await agreements.lockForProposal({
          actorId: input.principal.userId,
          householdId,
          participantIds,
        });
        if (!facts.actorActive) return errorResult("account-inactive");
        if (facts.actorNotSelected) return errorResult("not-selected");
        if (facts.actorExcluded) return errorResult("not-participant");
        if (facts.agreementExists && !facts.agreement)
          return errorResult("not-authorized");
        const members = input.participants.map((participant) => {
          const membershipId = new HouseholdMembershipId(
            participant.membershipId.toString(),
          );
          return {
            membershipId,
            weightBasisPoints: participant.weightBasisPoints,
            fact: facts.memberships.get(membershipId.toString()),
          };
        });
        if (members.some(({ fact }) => !fact?.membership?.active))
          return errorResult("membership-ended");
        if (members.some(({ fact }) => !fact?.accountActive))
          return errorResult("account-inactive");
        const hydratedParticipants = members.map(
          ({ membershipId, weightBasisPoints, fact }) => ({
            membershipId,
            weightBasisPoints,
            applicationUserId: fact?.membership?.applicationUserId,
          }),
        );
        const authorizedParticipants = hydratedParticipants.filter(
          (
            participant,
          ): participant is typeof participant & {
            applicationUserId: ApplicationUserId;
          } => participant.applicationUserId !== undefined,
        );
        if (authorizedParticipants.length !== hydratedParticipants.length)
          return errorResult("membership-ended");
        let authorizedTerms: AgreementTerms;
        try {
          authorizedTerms = new AgreementTerms(
            authorizedParticipants.map((participant) => ({
              membershipId: participant.membershipId,
              applicationUserId: participant.applicationUserId,
              weightBasisPoints: participant.weightBasisPoints,
            })),
          );
        } catch {
          return errorResult("invalid-terms");
        }
        const actorMembership = authorizedParticipants.find((participant) =>
          participant.applicationUserId.equals(input.principal.userId),
        );
        if (!actorMembership) return errorResult("not-participant");
        const actorFact = facts.memberships.get(
          actorMembership.membershipId.toString(),
        );
        if (!actorFact?.membership?.selected)
          return errorResult("not-selected");

        const agreement =
          facts.agreement ??
          HouseholdAgreement.create(agreementId, householdId);
        if (!agreement.householdId.equals(householdId))
          return errorResult("not-authorized");
        if (
          agreement.currentVersion &&
          !agreement.currentVersion.terms.participants.some(
            (participant) =>
              participant.applicationUserId.equals(input.principal.userId) &&
              participant.membershipId.equals(actorMembership.membershipId),
          )
        )
          return errorResult("not-participant");

        const proposal = agreement.propose({
          versionId,
          proposedByUserId: input.principal.userId,
          terms: authorizedTerms,
          at: this.now(),
          expectedActiveVersionId,
        });
        if (!proposal.ok) return errorResult(proposal.error);
        if (proposal.agreement === agreement)
          return {
            kind: "commit" as const,
            value: { ok: true as const, value: proposal.version },
          };
        if (
          !(await agreements.persistProposal({
            actorId: input.principal.userId,
            householdId,
            expectedActiveVersionId,
            agreement: proposal.agreement,
          }))
        )
          return errorResult("conflict");
        return {
          kind: "commit" as const,
          value: { ok: true as const, value: proposal.version },
        };
      },
    );
  }
}

export class DecideHouseholdAgreement {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAgreementCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    versionId: Uuid;
    decision: "confirm" | "reject";
  }): Promise<Result<AgreementDecisionResult, AgreementError>> {
    const versionId = new AgreementVersionId(input.versionId.toString());
    return this.unitOfWork.run<Result<AgreementDecisionResult, AgreementError>>(
      async ({ agreements }) => {
        const facts = await agreements.lockForDecision({
          actorId: input.principal.userId,
          versionId,
        });
        const now = this.now();
        if (!facts.actorActive) return errorResult("account-inactive");
        if (facts.actorNotSelected) return errorResult("not-selected");
        const agreement = facts.agreement;
        if (!agreement)
          return errorResult(
            facts.actorWasParticipant ? "membership-ended" : "not-authorized",
          );
        const version = agreement.versions.find((candidate) =>
          candidate.id.equals(versionId),
        );
        if (!version) return errorResult("conflict");
        const participant = version.terms.participants.find((candidate) =>
          candidate.applicationUserId.equals(input.principal.userId),
        );
        if (!participant) return errorResult("not-participant");
        const actorFact = facts.memberships.get(
          participant.membershipId.toString(),
        );
        const actorMembership = participantMembership(
          actorFact?.membership ?? null,
          input.principal.userId,
        );
        if (!actorMembership) return errorResult("membership-ended");
        if (!actorMembership.selected) return errorResult("not-selected");

        const decision = agreement.decide({
          versionId,
          membershipId: participant.membershipId,
          decision: input.decision,
          at: now,
        });
        if (!decision.ok) {
          if (decision.error === "not-participant")
            return errorResult("not-participant");
          if (decision.error === "terminal") return errorResult("terminal");
          return errorResult("conflict");
        }
        if (decision.replayed)
          return {
            kind: "commit" as const,
            value: {
              ok: true as const,
              value: {
                version: decision.version,
                activated: false,
                replayed: true,
              },
            },
          };
        if (decision.activated) {
          for (const agreedParticipant of version.terms.participants) {
            const fact = facts.memberships.get(
              agreedParticipant.membershipId.toString(),
            );
            if (!fact?.membership?.active)
              return errorResult("membership-ended");
            if (!fact.accountActive) return errorResult("account-inactive");
            if (
              !fact.membership.applicationUserId.equals(
                agreedParticipant.applicationUserId,
              )
            )
              return errorResult("membership-ended");
          }
        }
        if (
          !(await agreements.persistDecision({
            actorId: input.principal.userId,
            expectedVersion: version,
            agreement: decision.agreement,
          }))
        )
          return errorResult("conflict");
        return {
          kind: "commit" as const,
          value: {
            ok: true as const,
            value: {
              version: decision.version,
              activated: decision.activated,
              replayed: false,
            },
          },
        };
      },
    );
  }
}

export class WithdrawHouseholdAgreementProposal {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAgreementCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { principal: AuthenticatedPrincipal; versionId: Uuid }) {
    const versionId = new AgreementVersionId(input.versionId.toString());
    return this.unitOfWork.run<Result<AgreementVersion, AgreementError>>(
      async ({ agreements }) => {
        const facts = await agreements.lockForDecision({
          actorId: input.principal.userId,
          versionId,
        });
        const now = this.now();
        if (!facts.actorActive) return errorResult("account-inactive");
        if (facts.actorNotSelected) return errorResult("not-selected");
        const agreement = facts.agreement;
        if (!agreement)
          return errorResult(
            facts.actorWasParticipant ? "membership-ended" : "not-authorized",
          );
        const version = agreement.versions.find((candidate) =>
          candidate.id.equals(versionId),
        );
        if (!version) return errorResult("conflict");
        const participant = version.terms.participants.find((candidate) =>
          candidate.applicationUserId.equals(input.principal.userId),
        );
        if (!participant) return errorResult("not-participant");
        const membership = participantMembership(
          facts.memberships.get(participant.membershipId.toString())
            ?.membership ?? null,
          input.principal.userId,
        );
        if (!membership) return errorResult("membership-ended");
        if (!membership.selected) return errorResult("not-selected");
        const withdrawal = agreement.withdraw({
          versionId,
          membershipId: participant.membershipId,
          actorId: input.principal.userId,
          at: now,
        });
        if (!withdrawal.ok) {
          if (withdrawal.error === "not-participant")
            return errorResult("not-participant");
          if (withdrawal.error === "terminal") return errorResult("terminal");
          return errorResult("conflict");
        }
        if (withdrawal.replayed)
          return {
            kind: "commit" as const,
            value: { ok: true as const, value: withdrawal.version },
          };
        if (
          !(await agreements.persistWithdrawal({
            actorId: input.principal.userId,
            membershipId: participant.membershipId,
            expectedVersion: version,
            agreement: withdrawal.agreement,
          }))
        )
          return errorResult("conflict");
        return {
          kind: "commit" as const,
          value: { ok: true as const, value: withdrawal.version },
        };
      },
    );
  }
}

export class ListHouseholdAgreements {
  constructor(private readonly agreements: HouseholdAgreementRepository) {}
  execute(input: { principal: AuthenticatedPrincipal }) {
    return this.agreements.listForSelectedHousehold(input.principal.userId);
  }
}

export type { AgreementError };
