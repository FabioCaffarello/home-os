import { ApplicationUserId } from "@home-os/core/identity";
import { AggregateRoot, type Result } from "@home-os/kernel";
import { HouseholdId } from "./household-id";
import { HouseholdInvitationId } from "./household-invitation-id";
import { InvitationSecretDigest } from "./invitation-secret-digest";

export const INVITATION_LIFETIME_MS = 48 * 60 * 60 * 1000;
export const ADMISSION_REQUEST_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** Credential issuance has its own lifecycle, independent of a submitted request. */
export type InvitationLifecycle = "issued" | "claimed" | "revoked";
/** A claimed invitation opens exactly one independently modeled admission request. */
export type AdmissionRequestLifecycle =
  "pending" | "approved" | "rejected" | "withdrawn";
export type HouseholdInvitationState =
  "issued" | "claimed" | "approved" | "rejected" | "revoked" | "withdrawn";
export type HouseholdInvitationViewState = HouseholdInvitationState | "expired";
export type HouseholdInvitationDecision = "approved" | "rejected";

export type InvitationTransitionError =
  | "expired"
  | "already-claimed"
  | "not-claimant"
  | "not-issued"
  | "not-pending"
  | "terminal";

/**
 * One persisted invitation is the aggregate root for its single claim and the
 * admission request opened by that claim. The two lifecycles are represented
 * separately because an issued credential may be revoked, while only a
 * claimed credential can have a pending/decided/withdrawn request.
 */
export class HouseholdInvitation extends AggregateRoot<HouseholdInvitationId> {
  private readonly issuedAtMs: number;
  private readonly expiresAtMs: number;
  private readonly claimedAtMs: number | null;
  private readonly decidedAtMs: number | null;

  private constructor(
    id: HouseholdInvitationId,
    readonly householdId: HouseholdId,
    readonly issuerId: ApplicationUserId,
    readonly secretDigest: InvitationSecretDigest,
    issuedAt: Date,
    expiresAt: Date,
    readonly invitationLifecycle: InvitationLifecycle,
    readonly requestLifecycle: AdmissionRequestLifecycle | null,
    readonly claimantId: ApplicationUserId | null,
    claimedAt: Date | null,
    decidedAt: Date | null,
    readonly decidedBy: ApplicationUserId | null,
  ) {
    super(id);
    const claimed = invitationLifecycle === "claimed";
    const decided =
      requestLifecycle === "approved" || requestLifecycle === "rejected";
    if (
      !["issued", "claimed", "revoked"].includes(invitationLifecycle) ||
      (requestLifecycle !== null &&
        !["pending", "approved", "rejected", "withdrawn"].includes(
          requestLifecycle,
        )) ||
      !(id instanceof HouseholdInvitationId) ||
      !(householdId instanceof HouseholdId) ||
      !(issuerId instanceof ApplicationUserId) ||
      !(secretDigest instanceof InvitationSecretDigest) ||
      (claimantId !== null && !(claimantId instanceof ApplicationUserId)) ||
      (decidedBy !== null && !(decidedBy instanceof ApplicationUserId)) ||
      !Number.isFinite(issuedAt.getTime()) ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= issuedAt.getTime() ||
      claimed !== (claimantId !== null) ||
      claimed !== (claimedAt !== null) ||
      claimed !== (requestLifecycle !== null) ||
      decided !== (decidedAt !== null) ||
      decided !== (decidedBy !== null) ||
      (invitationLifecycle === "revoked" && requestLifecycle !== null) ||
      (claimedAt !== null &&
        (!Number.isFinite(claimedAt.getTime()) ||
          claimedAt.getTime() < issuedAt.getTime())) ||
      (decidedAt !== null &&
        (!Number.isFinite(decidedAt.getTime()) ||
          claimedAt === null ||
          decidedAt.getTime() < claimedAt.getTime()))
    )
      throw new RangeError(
        "Invitation and admission lifecycle state is invalid",
      );
    this.issuedAtMs = issuedAt.getTime();
    this.expiresAtMs = expiresAt.getTime();
    this.claimedAtMs = claimedAt?.getTime() ?? null;
    this.decidedAtMs = decidedAt?.getTime() ?? null;
    Object.freeze(this);
  }

  static issue(input: {
    id: HouseholdInvitationId;
    householdId: HouseholdId;
    issuerId: ApplicationUserId;
    secretDigest: InvitationSecretDigest;
    issuedAt: Date;
    expiresAt: Date;
  }): HouseholdInvitation {
    return new HouseholdInvitation(
      input.id,
      input.householdId,
      input.issuerId,
      input.secretDigest,
      input.issuedAt,
      input.expiresAt,
      "issued",
      null,
      null,
      null,
      null,
      null,
    );
  }

  /** Rebuilds validated domain state from a persistence adapter. */
  static reconstitute(input: {
    id: HouseholdInvitationId;
    householdId: HouseholdId;
    issuerId: ApplicationUserId;
    secretDigest: InvitationSecretDigest;
    issuedAt: Date;
    expiresAt: Date;
    invitationLifecycle: InvitationLifecycle;
    requestLifecycle: AdmissionRequestLifecycle | null;
    claimantId: ApplicationUserId | null;
    claimedAt: Date | null;
    decidedAt: Date | null;
    decidedBy: ApplicationUserId | null;
  }): HouseholdInvitation {
    return new HouseholdInvitation(
      input.id,
      input.householdId,
      input.issuerId,
      input.secretDigest,
      input.issuedAt,
      input.expiresAt,
      input.invitationLifecycle,
      input.requestLifecycle,
      input.claimantId,
      input.claimedAt,
      input.decidedAt,
      input.decidedBy,
    );
  }

  get state(): HouseholdInvitationState {
    if (this.invitationLifecycle === "revoked") return "revoked";
    if (this.invitationLifecycle === "issued") return "issued";
    return this.requestLifecycle === "pending"
      ? "claimed"
      : (this.requestLifecycle as HouseholdInvitationState);
  }

  get issuedAt(): Date {
    return new Date(this.issuedAtMs);
  }
  get expiresAt(): Date {
    return new Date(this.expiresAtMs);
  }
  get claimedAt(): Date | null {
    return this.claimedAtMs === null ? null : new Date(this.claimedAtMs);
  }
  get decidedAt(): Date | null {
    return this.decidedAtMs === null ? null : new Date(this.decidedAtMs);
  }
  get requestExpiresAt(): Date | null {
    return this.claimedAtMs === null
      ? null
      : new Date(this.claimedAtMs + ADMISSION_REQUEST_LIFETIME_MS);
  }

  viewState(now: Date): HouseholdInvitationViewState {
    if (
      this.invitationLifecycle === "issued" &&
      this.expiresAtMs <= now.getTime()
    )
      return "expired";
    if (
      this.requestLifecycle === "pending" &&
      this.claimedAtMs !== null &&
      this.claimedAtMs + ADMISSION_REQUEST_LIFETIME_MS <= now.getTime()
    )
      return "expired";
    return this.state;
  }

  claim(
    claimantId: ApplicationUserId,
    now: Date,
  ): Result<HouseholdInvitation, InvitationTransitionError> {
    if (this.invitationLifecycle !== "issued")
      return {
        ok: false,
        error:
          this.invitationLifecycle === "claimed"
            ? "already-claimed"
            : "terminal",
      };
    if (this.expiresAtMs <= now.getTime())
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: HouseholdInvitation.reconstitute({
        id: this.id,
        householdId: this.householdId,
        issuerId: this.issuerId,
        secretDigest: this.secretDigest,
        issuedAt: this.issuedAt,
        expiresAt: this.expiresAt,
        invitationLifecycle: "claimed",
        requestLifecycle: "pending",
        claimantId,
        claimedAt: now,
        decidedAt: null,
        decidedBy: null,
      }),
    };
  }

  revoke(now: Date): Result<HouseholdInvitation, InvitationTransitionError> {
    if (this.invitationLifecycle === "revoked")
      return { ok: true, value: this };
    if (this.invitationLifecycle !== "issued")
      return {
        ok: false,
        error:
          this.invitationLifecycle === "claimed"
            ? "already-claimed"
            : "terminal",
      };
    if (this.expiresAtMs <= now.getTime())
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: HouseholdInvitation.reconstitute({
        id: this.id,
        householdId: this.householdId,
        issuerId: this.issuerId,
        secretDigest: this.secretDigest,
        issuedAt: this.issuedAt,
        expiresAt: this.expiresAt,
        invitationLifecycle: "revoked",
        requestLifecycle: null,
        claimantId: null,
        claimedAt: null,
        decidedAt: null,
        decidedBy: null,
      }),
    };
  }

  withdraw(
    claimantId: ApplicationUserId,
    now: Date,
  ): Result<HouseholdInvitation, InvitationTransitionError> {
    if (!this.claimantId?.equals(claimantId))
      return { ok: false, error: "not-claimant" };
    if (this.requestLifecycle === "withdrawn") return { ok: true, value: this };
    if (this.requestLifecycle !== "pending")
      return {
        ok: false,
        error:
          this.viewState(now) === "expired"
            ? "expired"
            : this.requestLifecycle === null
              ? "not-pending"
              : "terminal",
      };
    if (this.viewState(now) === "expired")
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: HouseholdInvitation.reconstitute({
        id: this.id,
        householdId: this.householdId,
        issuerId: this.issuerId,
        secretDigest: this.secretDigest,
        issuedAt: this.issuedAt,
        expiresAt: this.expiresAt,
        invitationLifecycle: "claimed",
        requestLifecycle: "withdrawn",
        claimantId: this.claimantId,
        claimedAt: this.claimedAt,
        decidedAt: null,
        decidedBy: null,
      }),
    };
  }

  decide(
    administratorId: ApplicationUserId,
    decision: HouseholdInvitationDecision,
    now: Date,
  ): Result<HouseholdInvitation, InvitationTransitionError> {
    if (this.requestLifecycle === decision) return { ok: true, value: this };
    if (this.requestLifecycle !== "pending")
      return {
        ok: false,
        error:
          this.viewState(now) === "expired"
            ? "expired"
            : this.requestLifecycle === null
              ? "not-pending"
              : "terminal",
      };
    if (this.viewState(now) === "expired")
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: HouseholdInvitation.reconstitute({
        id: this.id,
        householdId: this.householdId,
        issuerId: this.issuerId,
        secretDigest: this.secretDigest,
        issuedAt: this.issuedAt,
        expiresAt: this.expiresAt,
        invitationLifecycle: "claimed",
        requestLifecycle: decision,
        claimantId: this.claimantId,
        claimedAt: this.claimedAt,
        decidedAt: now,
        decidedBy: administratorId,
      }),
    };
  }

  toJSON(): unknown {
    return {
      state: this.state,
      invitationLifecycle: this.invitationLifecycle,
      requestLifecycle: this.requestLifecycle,
      issuedAt: this.issuedAt.toISOString(),
      expiresAt: this.expiresAt.toISOString(),
      claimedAt: this.claimedAt?.toISOString() ?? null,
      requestExpiresAt: this.requestExpiresAt?.toISOString() ?? null,
    };
  }
}
