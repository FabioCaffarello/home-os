import type {
  AgreementDecisionFacts,
  AgreementMembershipFact,
  AgreementProposalFacts,
  HouseholdAgreementCommandRepositories,
  HouseholdAgreementCommandRepository,
} from "@home-os/core/agreements";
import type {
  HouseholdId,
  HouseholdMembershipId,
} from "@home-os/core/household";
import { HouseholdMembership } from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { TransactionDecision, UnitOfWork } from "@home-os/kernel";
import { HouseholdAgreement } from "../../src/agreements/domain/household-agreement";

type State = {
  accounts: Map<string, boolean>;
  memberships: Map<string, HouseholdMembership>;
  agreement: HouseholdAgreement | null;
};

/** Snapshot adapter for Agreement application tests. It makes no locking claims. */
export class InMemoryHouseholdAgreementCommandStore
  implements UnitOfWork<HouseholdAgreementCommandRepositories>
{
  private state: State = {
    accounts: new Map(),
    memberships: new Map(),
    agreement: null,
  };
  private failNextWrite = false;

  seedAccount(userId: ApplicationUserId, active = true): void {
    this.state.accounts.set(userId.toString(), active);
  }

  seedMembership(membership: HouseholdMembership, accountActive = true): void {
    this.state.memberships.set(membership.id.toString(), membership);
    if (!this.state.accounts.has(membership.applicationUserId.toString()))
      this.seedAccount(membership.applicationUserId, accountActive);
  }

  getAgreement(): HouseholdAgreement | null {
    const agreement = this.state.agreement;
    if (!agreement?.currentVersion) return agreement;
    const ends = agreement.currentVersion.terms.participants.flatMap(
      ({ membershipId }) => {
        const end = this.state.memberships.get(
          membershipId.toString(),
        )?.endedAt;
        return end ? [end.getTime()] : [];
      },
    );
    return HouseholdAgreement.reconstitute({
      id: agreement.id,
      householdId: agreement.householdId,
      versions: agreement.versions,
      blocked: ends.length > 0,
      blockedAt: ends.length ? new Date(Math.min(...ends)) : null,
    });
  }

  failNextPersistence(): void {
    this.failNextWrite = true;
  }

  async run<Value>(
    operation: (
      repositories: HouseholdAgreementCommandRepositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value> {
    const working: State = {
      accounts: new Map(this.state.accounts),
      memberships: new Map(this.state.memberships),
      agreement: this.getAgreement(),
    };
    const repository: HouseholdAgreementCommandRepository = {
      lockForProposal: async ({ actorId, householdId, participantIds }) => {
        const memberships = new Map<string, AgreementMembershipFact>();
        for (const id of participantIds) {
          const membership = working.memberships.get(id.toString()) ?? null;
          if (membership?.householdId.equals(householdId))
            memberships.set(id.toString(), {
              membership,
              accountActive:
                working.accounts.get(
                  membership.applicationUserId.toString(),
                ) === true,
            });
        }
        return {
          actorActive: working.accounts.get(actorId.toString()) === true,
          agreementExists: working.agreement !== null,
          memberships,
          agreement: working.agreement?.householdId.equals(householdId)
            ? working.agreement
            : null,
        } satisfies AgreementProposalFacts;
      },
      persistProposal: async ({
        actorId,
        householdId,
        expectedActiveVersionId,
        agreement,
      }) => {
        const current = working.agreement;
        const activeId = current?.currentVersion?.id ?? null;
        if (
          working.accounts.get(actorId.toString()) !== true ||
          !agreement.householdId.equals(householdId) ||
          (activeId?.toString() ?? null) !==
            (expectedActiveVersionId?.toString() ?? null) ||
          !agreement.pendingVersion ||
          (current && !current.id.equals(agreement.id)) ||
          agreement.pendingVersion.sequence !==
            1 +
              Math.max(
                0,
                ...(current?.versions.map((v) => v.sequence) ?? []),
              ) ||
          current?.pendingVersion
        )
          return false;
        if (this.consumeFailure()) return false;
        working.agreement = agreement;
        return true;
      },
      lockForDecision: async ({ actorId, versionId }) => {
        const agreement = working.agreement;
        const version = agreement?.versions.find((item) =>
          item.id.equals(versionId),
        );
        const participant = version?.terms.participants.find((item) =>
          item.applicationUserId.equals(actorId),
        );
        const memberships = new Map<string, AgreementMembershipFact>();
        if (version)
          for (const item of version.terms.participants) {
            const membership =
              working.memberships.get(item.membershipId.toString()) ?? null;
            memberships.set(item.membershipId.toString(), {
              membership,
              accountActive:
                working.accounts.get(item.applicationUserId.toString()) ===
                true,
            });
          }
        const activeMembership = participant
          ? memberships.get(participant.membershipId.toString())?.membership
          : null;
        const authorizedAgreement =
          activeMembership?.active &&
          activeMembership.applicationUserId.equals(actorId) &&
          activeMembership.selected
            ? agreement
            : null;
        return {
          actorActive: working.accounts.get(actorId.toString()) === true,
          actorWasParticipant: participant !== undefined,
          actorNotSelected:
            (activeMembership?.active && !activeMembership.selected) || false,
          memberships,
          agreement: authorizedAgreement ?? null,
        } satisfies AgreementDecisionFacts;
      },
      persistDecision: async ({ expectedVersion, agreement }) => {
        const current = working.agreement?.versions.find((item) =>
          item.id.equals(expectedVersion.id),
        );
        if (
          current?.state !== "proposed" ||
          JSON.stringify(current.toJSON()) !==
            JSON.stringify(expectedVersion.toJSON())
        )
          return false;
        if (this.consumeFailure()) return false;
        working.agreement = agreement;
        return true;
      },
      persistWithdrawal: async ({ expectedVersion, agreement }) => {
        const current = working.agreement?.versions.find((item) =>
          item.id.equals(expectedVersion.id),
        );
        if (
          current?.state !== "proposed" ||
          JSON.stringify(current.toJSON()) !==
            JSON.stringify(expectedVersion.toJSON())
        )
          return false;
        if (this.consumeFailure()) return false;
        working.agreement = agreement;
        return true;
      },
    };
    const result = await operation({ agreements: repository });
    if (result.kind === "commit") this.state = working;
    return result.value;
  }

  private consumeFailure(): boolean {
    const failed = this.failNextWrite;
    this.failNextWrite = false;
    return failed;
  }
}

export function householdAgreementMembership(input: {
  id: HouseholdMembershipId;
  householdId: HouseholdId;
  userId: ApplicationUserId;
  selected?: boolean;
  createdAt: Date;
}): HouseholdMembership {
  return new HouseholdMembership(
    input.id,
    input.householdId,
    input.userId,
    "member",
    1,
    input.selected ?? true,
    input.createdAt,
  );
}
