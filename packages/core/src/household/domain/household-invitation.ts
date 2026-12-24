import { AggregateRoot, type Uuid } from "@home-os/kernel";

export const INVITATION_LIFETIME_MS = 48 * 60 * 60 * 1000;
export const ADMISSION_REQUEST_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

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

/** Independent aggregate for a manually shared, single-claim Household invitation. */
export class HouseholdInvitation extends AggregateRoot<Uuid> {
  private readonly issuedAtMs: number;
  private readonly expiresAtMs: number;
  private readonly claimedAtMs: number | null;
  private readonly decidedAtMs: number | null;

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

  constructor(
    id: Uuid,
    readonly householdId: Uuid,
    readonly issuerId: Uuid,
    readonly secretDigest: string | null,
    issuedAt: Date,
    expiresAt: Date,
    readonly state: HouseholdInvitationState,
    readonly claimantId: Uuid | null = null,
    claimedAt: Date | null = null,
    decidedAt: Date | null = null,
    readonly decidedBy: Uuid | null = null,
  ) {
    super(id);
    if (secretDigest !== null && !/^[0-9a-f]{64}$/.test(secretDigest))
      throw new Error("Invitation secret digest must be SHA-256 hex");
    if (
      !Number.isFinite(issuedAt.getTime()) ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= issuedAt.getTime()
    )
      throw new Error("Invitation deadlines are invalid");
    const hasClaim = claimantId !== null && claimedAt !== null;
    const hasDecision = decidedAt !== null && decidedBy !== null;
    if (
      (state === "issued" && (claimantId || claimedAt || hasDecision)) ||
      (state === "claimed" && (!hasClaim || hasDecision)) ||
      ((state === "approved" || state === "rejected") &&
        (!hasClaim || !hasDecision)) ||
      (state === "revoked" && (claimantId || claimedAt || hasDecision)) ||
      (state === "withdrawn" && (!hasClaim || hasDecision))
    )
      throw new Error("Invitation lifecycle fields do not match its state");
    this.issuedAtMs = issuedAt.getTime();
    this.expiresAtMs = expiresAt.getTime();
    this.claimedAtMs = claimedAt?.getTime() ?? null;
    this.decidedAtMs = decidedAt?.getTime() ?? null;
    if (
      (this.claimedAtMs !== null &&
        (!Number.isFinite(this.claimedAtMs) ||
          this.claimedAtMs < this.issuedAtMs)) ||
      (this.decidedAtMs !== null &&
        (!Number.isFinite(this.decidedAtMs) ||
          this.claimedAtMs === null ||
          this.decidedAtMs < this.claimedAtMs))
    )
      throw new Error("Invitation lifecycle timestamps are invalid");
    Object.freeze(this);
  }

  viewState(now: Date): HouseholdInvitationViewState {
    if (this.state === "issued" && this.expiresAtMs <= now.getTime())
      return "expired";
    if (
      this.state === "claimed" &&
      this.claimedAtMs !== null &&
      this.claimedAtMs + ADMISSION_REQUEST_LIFETIME_MS <= now.getTime()
    )
      return "expired";
    return this.state;
  }

  claim(
    claimantId: Uuid,
    now: Date,
  ):
    | { ok: true; value: HouseholdInvitation }
    | { ok: false; error: InvitationTransitionError } {
    if (this.state === "claimed" && this.claimantId?.equals(claimantId))
      return { ok: true, value: this };
    if (this.state !== "issued")
      return {
        ok: false,
        error: this.state === "claimed" ? "already-claimed" : "terminal",
      };
    if (this.expiresAtMs <= now.getTime())
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: new HouseholdInvitation(
        this.id,
        this.householdId,
        this.issuerId,
        this.secretDigest,
        this.issuedAt,
        this.expiresAt,
        "claimed",
        claimantId,
        now,
      ),
    };
  }

  revoke(
    now: Date,
  ):
    | { ok: true; value: HouseholdInvitation }
    | { ok: false; error: InvitationTransitionError } {
    if (this.state === "revoked") return { ok: true, value: this };
    if (this.state !== "issued")
      return {
        ok: false,
        error: this.state === "claimed" ? "already-claimed" : "terminal",
      };
    if (this.expiresAtMs <= now.getTime())
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: new HouseholdInvitation(
        this.id,
        this.householdId,
        this.issuerId,
        this.secretDigest,
        this.issuedAt,
        this.expiresAt,
        "revoked",
      ),
    };
  }

  withdraw(
    claimantId: Uuid,
    now: Date,
  ):
    | { ok: true; value: HouseholdInvitation }
    | { ok: false; error: InvitationTransitionError } {
    if (!this.claimantId?.equals(claimantId))
      return { ok: false, error: "not-claimant" };
    if (this.state === "withdrawn") return { ok: true, value: this };
    if (this.state !== "claimed")
      return {
        ok: false,
        error:
          this.viewState(now) === "expired"
            ? "expired"
            : ["approved", "rejected", "revoked", "withdrawn"].includes(
                  this.state,
                )
              ? "terminal"
              : "not-pending",
      };
    if (this.viewState(now) === "expired")
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: new HouseholdInvitation(
        this.id,
        this.householdId,
        this.issuerId,
        this.secretDigest,
        this.issuedAt,
        this.expiresAt,
        "withdrawn",
        this.claimantId,
        this.claimedAt,
      ),
    };
  }

  decide(
    administratorId: Uuid,
    decision: HouseholdInvitationDecision,
    now: Date,
  ):
    | { ok: true; value: HouseholdInvitation }
    | { ok: false; error: InvitationTransitionError } {
    if (this.state === decision) return { ok: true, value: this };
    if (this.state !== "claimed")
      return {
        ok: false,
        error:
          this.viewState(now) === "expired"
            ? "expired"
            : ["approved", "rejected", "revoked", "withdrawn"].includes(
                  this.state,
                )
              ? "terminal"
              : "not-pending",
      };
    if (this.viewState(now) === "expired")
      return { ok: false, error: "expired" };
    return {
      ok: true,
      value: new HouseholdInvitation(
        this.id,
        this.householdId,
        this.issuerId,
        this.secretDigest,
        this.issuedAt,
        this.expiresAt,
        decision,
        this.claimantId,
        this.claimedAt,
        now,
        administratorId,
      ),
    };
  }

  toJSON(): unknown {
    return {
      state: this.state,
      issuedAt: this.issuedAt.toISOString(),
      expiresAt: this.expiresAt.toISOString(),
      claimedAt: this.claimedAt?.toISOString() ?? null,
      requestExpiresAt: this.requestExpiresAt?.toISOString() ?? null,
    };
  }
}
