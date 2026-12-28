import type {
  HouseholdAdmissionCommandRepositories,
  HouseholdAdmissionCommandRepository,
  HouseholdAdmissionMembershipRepository,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { TransactionDecision, UnitOfWork } from "@home-os/kernel";
import type { HouseholdId } from "../../../src/household/domain/household-id";
import type { HouseholdInvitation } from "../../../src/household/domain/household-invitation";
import type { HouseholdInvitationId } from "../../../src/household/domain/household-invitation-id";
import type { HouseholdMembership } from "../../../src/household/domain/household-membership";

type State = {
  accounts: Map<string, boolean>;
  invitations: Map<string, HouseholdInvitation>;
  memberships: Map<string, HouseholdMembership>;
  requestKeys: Map<string, string>;
  failedClaims: Map<string, Date[]>;
};

function emptyState(): State {
  return {
    accounts: new Map(),
    invitations: new Map(),
    memberships: new Map(),
    requestKeys: new Map(),
    failedClaims: new Map(),
  };
}

/** Snapshot UoW for isolated Admission application tests; it makes no lock claims. */
export class InMemoryAdmissionCommandStore
  implements UnitOfWork<HouseholdAdmissionCommandRepositories>
{
  private state = emptyState();
  private active = false;
  private failDecisionPersistence = false;

  failNextDecisionPersistence(): void {
    this.failDecisionPersistence = true;
  }

  seedAccount(userId: ApplicationUserId, active = true): void {
    this.state.accounts.set(userId.toString(), active);
  }
  seedInvitation(invitation: HouseholdInvitation): void {
    this.state.invitations.set(invitation.id.toString(), invitation);
  }
  seedMembership(membership: HouseholdMembership): void {
    this.state.memberships.set(membership.id.toString(), membership);
    if (!this.state.accounts.has(membership.applicationUserId.toString()))
      this.seedAccount(membership.applicationUserId);
  }
  setAccountActive(userId: ApplicationUserId, active: boolean): void {
    this.state.accounts.set(userId.toString(), active);
  }
  getInvitation(id: HouseholdInvitationId): HouseholdInvitation | undefined {
    return this.state.invitations.get(id.toString());
  }
  getMembershipsForUser(userId: ApplicationUserId): HouseholdMembership[] {
    return [...this.state.memberships.values()].filter((membership) =>
      membership.applicationUserId.equals(userId),
    );
  }

  async run<Value>(
    operation: (
      repositories: HouseholdAdmissionCommandRepositories,
    ) => Promise<TransactionDecision<Value>>,
  ): Promise<Value> {
    if (this.active)
      throw new Error("Nested test transactions are unsupported");
    this.active = true;
    const working: State = {
      accounts: new Map(this.state.accounts),
      invitations: new Map(this.state.invitations),
      memberships: new Map(this.state.memberships),
      requestKeys: new Map(this.state.requestKeys),
      failedClaims: new Map(
        [...this.state.failedClaims].map(([key, dates]) => [key, [...dates]]),
      ),
    };
    const membershipsFor = (userId: ApplicationUserId) =>
      [...working.memberships.values()].filter(
        (membership) =>
          membership.active && membership.applicationUserId.equals(userId),
      );
    const administratorFor = (
      userId: ApplicationUserId,
      householdId: HouseholdId,
    ) =>
      membershipsFor(userId).find(
        (membership) =>
          membership.householdId.equals(householdId) &&
          membership.role === "administrator",
      ) ?? null;
    const admissions: HouseholdAdmissionCommandRepository = {
      async lockForIssue({ actorUserId, householdId, requestKey }) {
        const active = working.accounts.get(actorUserId.toString()) === true;
        const key = `${actorUserId}:${requestKey}`;
        const replayId = working.requestKeys.get(key);
        const administrator = active
          ? administratorFor(actorUserId, householdId)
          : null;
        const replay = replayId ? working.invitations.get(replayId) : null;
        return {
          actorActive: active,
          administratorMembership: administrator?.selected
            ? administrator
            : null,
          replay:
            administrator?.selected && replay?.householdId.equals(householdId)
              ? replay
              : null,
        };
      },
      async persistIssue({ actorUserId, householdId, requestKey, invitation }) {
        if (
          working.accounts.get(actorUserId.toString()) !== true ||
          !administratorFor(actorUserId, householdId)?.selected ||
          working.invitations.has(invitation.id.toString())
        )
          return false;
        const key = `${actorUserId}:${requestKey}`;
        if (working.requestKeys.has(key)) return false;
        working.invitations.set(invitation.id.toString(), invitation);
        working.requestKeys.set(key, invitation.id.toString());
        return true;
      },
      async lockForClaim({ actorUserId, secretDigest, now }) {
        const active = working.accounts.get(actorUserId.toString()) === true;
        const invitation = active
          ? ([...working.invitations.values()].find(
              (candidate) =>
                candidate.secretDigest?.value === secretDigest &&
                candidate.viewState(now) === "issued",
            ) ?? null)
          : null;
        const attempts = (
          working.failedClaims.get(actorUserId.toString()) ?? []
        ).filter((date) => date.getTime() > now.getTime() - 15 * 60 * 1000);
        working.failedClaims.set(actorUserId.toString(), attempts);
        return {
          actorActive: active,
          invitation,
          applicantMemberships: active ? membershipsFor(actorUserId) : [],
          recentFailedClaims: attempts.length,
        };
      },
      async recordFailedClaim({ actorUserId, now }) {
        const attempts = working.failedClaims.get(actorUserId.toString()) ?? [];
        attempts.push(now);
        working.failedClaims.set(actorUserId.toString(), attempts);
      },
      async persistClaim({ actorUserId, invitation, expectedState }) {
        const current = working.invitations.get(invitation.id.toString());
        if (
          !current ||
          current.state !== expectedState ||
          working.accounts.get(actorUserId.toString()) !== true
        )
          return false;
        working.invitations.set(invitation.id.toString(), invitation);
        return true;
      },
      async lockForMutation({ actorUserId, invitationId }) {
        const active = working.accounts.get(actorUserId.toString()) === true;
        const current = active
          ? working.invitations.get(invitationId.toString())
          : null;
        const administratorMembership = current
          ? administratorFor(actorUserId, current.householdId)
          : null;
        const invitation =
          current &&
          (administratorMembership || current.claimantId?.equals(actorUserId))
            ? current
            : null;
        const applicantActive = invitation?.claimantId
          ? working.accounts.get(invitation.claimantId.toString()) === true
          : false;
        return {
          staleFacts: false,
          actorActive: active,
          applicantActive,
          invitation,
          administratorMembership,
          applicantMemberships:
            administratorMembership &&
            applicantActive &&
            invitation?.state === "claimed" &&
            invitation.claimantId
              ? membershipsFor(invitation.claimantId)
              : [],
        };
      },
      async persistTransition({ actorUserId, invitation, expectedState }) {
        const current = working.invitations.get(invitation.id.toString());
        if (
          !current ||
          current.state !== expectedState ||
          working.accounts.get(actorUserId.toString()) !== true
        )
          return false;
        working.invitations.set(invitation.id.toString(), invitation);
        return true;
      },
      async lockForDecision({ actorUserId, invitationId }) {
        return this.lockForMutation({ actorUserId, invitationId });
      },
      async persistDecision({
        actorUserId,
        invitation,
        expectedState,
        createdMembershipId,
      }) {
        if (thisStore.failDecisionPersistence) {
          thisStore.failDecisionPersistence = false;
          return false;
        }
        if (
          (invitation.state === "approved" &&
            (!createdMembershipId ||
              !working.memberships.has(createdMembershipId.toString()))) ||
          (invitation.state === "rejected" && createdMembershipId !== null)
        )
          return false;
        return admissions.persistTransition({
          actorUserId,
          invitation,
          expectedState,
          now: invitation.decidedAt ?? invitation.claimedAt ?? new Date(0),
        });
      },
    };
    const thisStore = this;
    const memberships: HouseholdAdmissionMembershipRepository = {
      async addAdmissionMembership(membership) {
        if (
          !membership.active ||
          working.memberships.has(membership.id.toString()) ||
          membershipsFor(membership.applicationUserId).some((existing) =>
            existing.householdId.equals(membership.householdId),
          )
        )
          return false;
        working.memberships.set(membership.id.toString(), membership);
        return true;
      },
    };
    try {
      const decision = await operation({ admissions, memberships });
      if (decision.kind === "commit") this.state = working;
      return decision.value;
    } finally {
      this.active = false;
    }
  }
}
