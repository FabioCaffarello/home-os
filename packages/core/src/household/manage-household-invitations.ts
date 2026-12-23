import type { Result } from "@home-os/kernel";
import { Uuid } from "@home-os/kernel";
import type { AuthenticatedPrincipal } from "../identity/application-user.repository";
import {
  INVITATION_LIFETIME_MS,
  type HouseholdInvitation,
  type HouseholdInvitationDecision,
} from "./household-invitation";
import type {
  HouseholdInvitationRepository,
  InvitationCodeService,
  InvitationAdmissionError,
} from "./household-invitation.repository";

export type IssueInvitationError =
  InvitationAdmissionError | "invalid-request-key";

/** Emits the only copy of a manually shared invitation code. */
export class IssueHouseholdInvitation {
  constructor(
    private readonly invitations: HouseholdInvitationRepository,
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
    const issuedAt = this.now();
    const secret = await this.codes.issue();
    const created = await this.invitations.issueForSelectedHousehold({
      applicationUserId: input.principal.userId,
      householdId: input.householdId,
      id: new Uuid(this.createId()),
      requestKey: input.requestKey,
      secretDigest: secret.digest,
      issuedAt,
      expiresAt: new Date(issuedAt.getTime() + INVITATION_LIFETIME_MS),
    });
    if (!created.ok) return created;
    return {
      ok: true,
      value: {
        invitation: created.value.invitation,
        code: created.value.replayed ? null : secret.code,
        replayed: created.value.replayed,
      },
    };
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
    private readonly invitations: HouseholdInvitationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: { principal: AuthenticatedPrincipal; invitationId: Uuid }) {
    return this.invitations.revoke({
      applicationUserId: input.principal.userId,
      invitationId: input.invitationId,
      now: this.now(),
    });
  }
}

/** Codes are digested before crossing into the persistence port. */
export class ClaimHouseholdInvitation {
  constructor(
    private readonly invitations: HouseholdInvitationRepository,
    private readonly codes: InvitationCodeService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { principal: AuthenticatedPrincipal; code: string }) {
    const candidate = /^HHI-[0-9a-f]{64}$/u.test(input.code)
      ? input.code
      : "HHI-invalid-code-format";
    const digest = await this.codes.digest(candidate);
    return this.invitations.claim({
      applicationUserId: input.principal.userId,
      secretDigest: digest,
      now: this.now(),
    });
  }
}

export class ListMyAdmissionRequests {
  constructor(
    private readonly invitations: HouseholdInvitationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { principal: AuthenticatedPrincipal }) {
    const request = await this.invitations.listMyAdmissionRequests({
      applicationUserId: input.principal.userId,
      now: this.now(),
    });
    return { ok: true as const, value: request };
  }
}

export class WithdrawAdmissionRequest {
  constructor(
    private readonly invitations: HouseholdInvitationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: { principal: AuthenticatedPrincipal; invitationId: Uuid }) {
    return this.invitations.withdraw({
      applicationUserId: input.principal.userId,
      invitationId: input.invitationId,
      now: this.now(),
    });
  }
}

export class DecideAdmissionRequest {
  constructor(
    private readonly invitations: HouseholdInvitationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: {
    principal: AuthenticatedPrincipal;
    invitationId: Uuid;
    decision: HouseholdInvitationDecision;
  }) {
    return this.invitations.decide({
      applicationUserId: input.principal.userId,
      invitationId: input.invitationId,
      decision: input.decision,
      now: this.now(),
    });
  }
}
