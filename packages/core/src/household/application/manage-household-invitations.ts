import {
  ApplicationUserId,
  type AuthenticatedPrincipal,
} from "@home-os/core/identity";
import type { Result, UnitOfWork, Uuid } from "@home-os/kernel";
import { HouseholdId } from "../domain/household-id";
import {
  HouseholdInvitation,
  INVITATION_LIFETIME_MS,
} from "../domain/household-invitation";
import { HouseholdInvitationId } from "../domain/household-invitation-id";
import { InvitationSecretDigest } from "../domain/invitation-secret-digest";
import type { HouseholdAdmissionCommandRepositories } from "./household-admission-command.repository";
import type {
  AdmissionRequestStatus,
  HouseholdInvitationRepository,
  InvitationAdmissionError,
  InvitationCodeService,
} from "./household-invitation.repository";

export type IssueInvitationError =
  InvitationAdmissionError | "invalid-request-key";

function transitionError(
  error:
    | "expired"
    | "already-claimed"
    | "not-claimant"
    | "not-issued"
    | "not-pending"
    | "terminal",
): InvitationAdmissionError {
  return error === "not-claimant" || error === "not-issued"
    ? "not-authorized"
    : error;
}

/** Emits the only copy of a manually shared invitation code. */
export class IssueHouseholdInvitation {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAdmissionCommandRepositories>,
    private readonly codes: InvitationCodeService,
    private readonly createId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    requestKey: Uuid;
  }): Promise<
    Result<
      {
        invitation: HouseholdInvitation;
        code: string | null;
        replayed: boolean;
      },
      IssueInvitationError
    >
  > {
    const householdId = new HouseholdId(input.householdId.toString());
    const issuedAt = this.now();
    return this.unitOfWork.run<
      Result<
        {
          invitation: HouseholdInvitation;
          code: string | null;
          replayed: boolean;
        },
        IssueInvitationError
      >
    >(async ({ admissions }) => {
      const facts = await admissions.lockForIssue({
        actorUserId: input.principal.userId,
        householdId,
        requestKey: input.requestKey.toString(),
      });
      if (!facts.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      const administrator = facts.administratorMembership;
      if (
        !administrator?.canAdministerHousehold(householdId) ||
        !administrator.selected
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      if (facts.replay) {
        if (!facts.replay.householdId.equals(householdId))
          return { kind: "rollback", value: { ok: false, error: "conflict" } };
        return {
          kind: "commit",
          value: {
            ok: true,
            value: { invitation: facts.replay, code: null, replayed: true },
          },
        };
      }
      const secret = await this.codes.issue();
      const invitation = HouseholdInvitation.issue({
        id: new HouseholdInvitationId(this.createId()),
        householdId,
        issuerId: new ApplicationUserId(input.principal.userId.toString()),
        secretDigest: new InvitationSecretDigest(secret.digest),
        issuedAt,
        expiresAt: new Date(issuedAt.getTime() + INVITATION_LIFETIME_MS),
      });
      if (
        !(await admissions.persistIssue({
          actorUserId: input.principal.userId,
          householdId,
          requestKey: input.requestKey.toString(),
          invitation,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return {
        kind: "commit",
        value: {
          ok: true,
          value: { invitation, code: secret.code, replayed: false },
        },
      };
    });
  }
}

/** Explicit query for invitations the active selected-Household admin may see. */
export class ListHouseholdInvitations {
  constructor(private readonly invitations: HouseholdInvitationRepository) {}
  execute(input: { principal: AuthenticatedPrincipal }) {
    return this.invitations.listForSelectedHousehold({
      applicationUserId: input.principal.userId,
    });
  }
}

export class RevokeHouseholdInvitation {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAdmissionCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    invitationId: Uuid;
  }) {
    const invitationId = new HouseholdInvitationId(
      input.invitationId.toString(),
    );
    const now = this.now();
    return this.unitOfWork.run<
      Result<{ status: "revoked" }, InvitationAdmissionError>
    >(async ({ admissions }) => {
      const facts = await admissions.lockForMutation({
        actorUserId: input.principal.userId,
        invitationId,
      });
      if (!facts.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      const invitation = facts.invitation;
      if (!invitation)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      if (
        !facts.administratorMembership?.canAdministerHousehold(
          invitation.householdId,
        )
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const revoked = invitation.revoke(now);
      if (!revoked.ok)
        return {
          kind: "rollback",
          value: { ok: false, error: transitionError(revoked.error) },
        };
      if (revoked.value === invitation)
        return {
          kind: "commit",
          value: { ok: true, value: { status: "revoked" } },
        };
      if (
        !(await admissions.persistTransition({
          actorUserId: input.principal.userId,
          invitation: revoked.value,
          expectedState: "issued",
          now,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return {
        kind: "commit",
        value: { ok: true, value: { status: "revoked" } },
      };
    });
  }
}

/** Codes are digested before crossing into the persistence port. */
export class ClaimHouseholdInvitation {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAdmissionCommandRepositories>,
    private readonly codes: InvitationCodeService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { principal: AuthenticatedPrincipal; code: string }) {
    const candidate = /^HHI-[0-9a-f]{64}$/u.test(input.code)
      ? input.code
      : "HHI-invalid-code-format";
    const secretDigest = await this.codes.digest(candidate);
    const now = this.now();
    return this.unitOfWork.run<
      Result<
        HouseholdInvitation,
        | "unavailable"
        | "rate-limited"
        | "not-eligible"
        | "selection-conflict"
        | "conflict"
      >
    >(async ({ admissions }) => {
      const facts = await admissions.lockForClaim({
        actorUserId: input.principal.userId,
        secretDigest,
        now,
      });
      if (!facts.actorActive)
        return { kind: "rollback", value: { ok: false, error: "unavailable" } };
      const invitation = facts.invitation;
      const eligible = facts.applicantMemberships;
      const selectedCount = eligible.filter(
        (membership) => membership.selected,
      ).length;
      if (selectedCount > 1 || (eligible.length > 0 && selectedCount !== 1))
        return {
          kind: "rollback",
          value: { ok: false, error: "selection-conflict" },
        };
      if (
        invitation?.viewState(now) === "issued" &&
        eligible.some((membership) =>
          membership.householdId.equals(invitation.householdId),
        )
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "not-eligible" },
        };
      if (invitation) {
        const claimed = invitation.claim(input.principal.userId, now);
        if (claimed.ok) {
          if (claimed.value === invitation)
            return { kind: "commit", value: { ok: true, value: invitation } };
          if (
            !(await admissions.persistClaim({
              actorUserId: input.principal.userId,
              invitation: claimed.value,
              expectedState: "issued",
              now,
            }))
          )
            return {
              kind: "rollback",
              value: { ok: false, error: "conflict" },
            };
          return { kind: "commit", value: { ok: true, value: claimed.value } };
        }
      }
      if (facts.recentFailedClaims >= 5)
        return {
          kind: "commit",
          value: { ok: false, error: "rate-limited" },
        };
      await admissions.recordFailedClaim({
        actorUserId: input.principal.userId,
        now,
      });
      return {
        kind: "commit",
        value: { ok: false, error: "unavailable" },
      };
    });
  }
}

export class ListMyAdmissionRequests {
  constructor(
    private readonly invitations: HouseholdInvitationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { principal: AuthenticatedPrincipal }) {
    const request: AdmissionRequestStatus[] =
      await this.invitations.listMyAdmissionRequests({
        applicationUserId: input.principal.userId,
        now: this.now(),
      });
    return { ok: true as const, value: request };
  }
}

export class WithdrawAdmissionRequest {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAdmissionCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    invitationId: Uuid;
  }) {
    const invitationId = new HouseholdInvitationId(
      input.invitationId.toString(),
    );
    const now = this.now();
    return this.unitOfWork.run<
      Result<{ status: "withdrawn" }, InvitationAdmissionError>
    >(async ({ admissions }) => {
      const facts = await admissions.lockForMutation({
        actorUserId: input.principal.userId,
        invitationId,
      });
      if (!facts.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      const invitation = facts.invitation;
      if (!invitation)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const withdrawn = invitation.withdraw(input.principal.userId, now);
      if (!withdrawn.ok)
        return {
          kind: "rollback",
          value: { ok: false, error: transitionError(withdrawn.error) },
        };
      if (withdrawn.value === invitation)
        return {
          kind: "commit",
          value: { ok: true, value: { status: "withdrawn" } },
        };
      if (
        !(await admissions.persistTransition({
          actorUserId: input.principal.userId,
          invitation: withdrawn.value,
          expectedState: "claimed",
          now,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return {
        kind: "commit",
        value: { ok: true, value: { status: "withdrawn" } },
      };
    });
  }
}
