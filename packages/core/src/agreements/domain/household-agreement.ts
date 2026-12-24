import type { ApplicationUserId } from "@home-os/core/identity";
import { AggregateRoot, Entity, type Uuid, ValueObject } from "@home-os/kernel";

export type AgreementVersionState =
  "draft" | "proposed" | "active" | "superseded" | "rejected" | "withdrawn";
export type AgreementConsent = "pending" | "confirmed" | "rejected";

/** A frozen participant entry for one exact HouseholdMembership period. */
export type AgreementParticipant = Readonly<{
  membershipId: Uuid;
  applicationUserId: ApplicationUserId;
  weightBasisPoints: number;
}>;

export type AgreementConsentRecord = Readonly<{
  membershipId: Uuid;
  decision: AgreementConsent;
  decidedAt: Date | null;
}>;

/** Version terms for shared expenses. Salary values are intentionally absent. */
export class AgreementTerms extends ValueObject {
  readonly participants: readonly AgreementParticipant[];

  constructor(participants: readonly AgreementParticipant[]) {
    super();
    if (participants.length < 2)
      throw new RangeError("An agreement requires at least two participants");
    const membershipIds = new Set<string>();
    let total = 0;
    for (const participant of participants) {
      const id = participant.membershipId.toString();
      if (membershipIds.has(id))
        throw new RangeError("Agreement membership periods must be unique");
      membershipIds.add(id);
      if (
        !Number.isSafeInteger(participant.weightBasisPoints) ||
        participant.weightBasisPoints < 1 ||
        participant.weightBasisPoints > 9999
      )
        throw new RangeError(
          "Agreement weights must be 1 to 9999 basis points",
        );
      total += participant.weightBasisPoints;
    }
    if (total !== 10_000)
      throw new RangeError(
        "Agreement weights must total exactly 10000 basis points",
      );
    this.participants = Object.freeze(
      [...participants]
        .sort((left, right) =>
          left.membershipId
            .toString()
            .localeCompare(right.membershipId.toString()),
        )
        .map((participant) => Object.freeze({ ...participant })),
    );
    Object.freeze(this);
  }

  toJSON(): unknown {
    return {
      policy: "proportional-explicit-weights",
      scale: "basis-points",
      participants: this.participants.map((participant) => ({
        membershipId: participant.membershipId.toString(),
        weightBasisPoints: participant.weightBasisPoints,
      })),
    };
  }
}

/** One immutable proposed or effective terms version. */
export class AgreementVersion extends Entity<Uuid> {
  readonly proposedAtMs: number;
  readonly effectiveFromMs: number | null;
  readonly effectiveUntilMs: number | null;
  readonly terminalAtMs: number | null;
  private readonly consentRecords: readonly {
    membershipId: Uuid;
    decision: AgreementConsent;
    decidedAtMs: number | null;
  }[];

  constructor(
    id: Uuid,
    readonly agreementId: Uuid,
    readonly householdId: Uuid,
    readonly sequence: number,
    readonly state: AgreementVersionState,
    readonly proposedByUserId: Uuid,
    proposedAt: Date,
    readonly terms: AgreementTerms,
    effectiveFrom: Date | null = null,
    effectiveUntil: Date | null = null,
    terminalAt: Date | null = null,
    consents?: readonly AgreementConsentRecord[],
  ) {
    super(id);
    if (!Number.isSafeInteger(sequence) || sequence < 1)
      throw new RangeError("Agreement version must be positive");
    if (!Number.isFinite(proposedAt.getTime()))
      throw new RangeError("Agreement proposal time is invalid");
    if (effectiveFrom && !Number.isFinite(effectiveFrom.getTime()))
      throw new RangeError("Agreement activation time is invalid");
    if (terminalAt && !Number.isFinite(terminalAt.getTime()))
      throw new RangeError("Agreement terminal time is invalid");
    if (["active", "superseded"].includes(state) !== (effectiveFrom !== null))
      throw new RangeError(
        "Effective agreement state requires an activation time",
      );
    if (
      (state === "superseded" && effectiveUntil === null) ||
      (!["active", "superseded"].includes(state) && effectiveUntil !== null)
    )
      throw new RangeError("Agreement effective end does not match its state");
    if (
      effectiveUntil &&
      (!Number.isFinite(effectiveUntil.getTime()) ||
        effectiveFrom === null ||
        effectiveUntil <= effectiveFrom)
    )
      throw new RangeError("Agreement effective interval is invalid");
    if (["rejected", "withdrawn"].includes(state) !== (terminalAt !== null))
      throw new RangeError("Terminal agreement state requires a timestamp");
    const records =
      consents ??
      terms.participants.map((participant) => ({
        membershipId: participant.membershipId,
        decision: "pending" as const,
        decidedAt: null,
      }));
    if (
      records.length !== terms.participants.length ||
      records.some(
        (record) =>
          !terms.participants.some((participant) =>
            participant.membershipId.equals(record.membershipId),
          ),
      )
    )
      throw new RangeError(
        "Consent records must match the immutable participants",
      );
    for (const record of records) {
      if (record.decision === "pending" && record.decidedAt !== null)
        throw new RangeError(
          "Pending consent cannot have a decision timestamp",
        );
      if (
        record.decision !== "pending" &&
        (record.decidedAt === null ||
          !Number.isFinite(record.decidedAt.getTime()))
      )
        throw new RangeError("Decided consent requires a valid timestamp");
    }
    if (
      ["active", "superseded"].includes(state) &&
      records.some((record) => record.decision !== "confirmed")
    )
      throw new RangeError(
        "An effective agreement version requires unanimous confirmation",
      );
    if (
      state === "rejected" &&
      !records.some((record) => record.decision === "rejected")
    )
      throw new RangeError(
        "A rejected agreement requires a rejection decision",
      );
    this.consentRecords = Object.freeze(
      [...records]
        .sort((left, right) =>
          left.membershipId
            .toString()
            .localeCompare(right.membershipId.toString()),
        )
        .map((record) =>
          Object.freeze({
            membershipId: record.membershipId,
            decision: record.decision,
            decidedAtMs: record.decidedAt?.getTime() ?? null,
          }),
        ),
    );
    this.proposedAtMs = proposedAt.getTime();
    this.effectiveFromMs = effectiveFrom?.getTime() ?? null;
    this.effectiveUntilMs = effectiveUntil?.getTime() ?? null;
    this.terminalAtMs = terminalAt?.getTime() ?? null;
    Object.freeze(this);
  }

  get consents(): readonly AgreementConsentRecord[] {
    return Object.freeze(
      this.consentRecords.map((record) =>
        Object.freeze({
          membershipId: record.membershipId,
          decision: record.decision,
          decidedAt:
            record.decidedAtMs === null ? null : new Date(record.decidedAtMs),
        }),
      ),
    );
  }

  get proposedAt(): Date {
    return new Date(this.proposedAtMs);
  }

  get effectiveFrom(): Date | null {
    return this.effectiveFromMs === null
      ? null
      : new Date(this.effectiveFromMs);
  }

  get effectiveUntil(): Date | null {
    return this.effectiveUntilMs === null
      ? null
      : new Date(this.effectiveUntilMs);
  }

  get terminalAt(): Date | null {
    return this.terminalAtMs === null ? null : new Date(this.terminalAtMs);
  }

  appliesAt(instant: Date): boolean {
    return (
      this.state === "active" &&
      this.effectiveFromMs !== null &&
      this.effectiveFromMs <= instant.getTime() &&
      (this.effectiveUntilMs === null ||
        instant.getTime() < this.effectiveUntilMs)
    );
  }

  submit(now: Date): AgreementVersion {
    if (this.state === "proposed") return this;
    if (this.state !== "draft")
      throw new RangeError("Only a draft agreement version can be submitted");
    return new AgreementVersion(
      this.id,
      this.agreementId,
      this.householdId,
      this.sequence,
      "proposed",
      this.proposedByUserId,
      now,
      this.terms,
    );
  }

  decide(input: {
    membershipId: Uuid;
    decision: "confirm" | "reject";
    at: Date;
  }):
    | { ok: true; version: AgreementVersion; replayed: boolean }
    | { ok: false; error: "not-participant" | "terminal" | "already-decided" } {
    const participant = this.terms.participants.find((item) =>
      item.membershipId.equals(input.membershipId),
    );
    if (!participant) return { ok: false, error: "not-participant" };
    const consent: AgreementConsent =
      input.decision === "confirm" ? "confirmed" : "rejected";
    const existingConsent = this.consents.find((item) =>
      item.membershipId.equals(input.membershipId),
    );
    if (existingConsent?.decision === consent)
      return { ok: true, version: this, replayed: true };
    if (this.state !== "proposed") return { ok: false, error: "terminal" };
    if (existingConsent?.decision !== "pending")
      return { ok: false, error: "already-decided" };
    const consents = this.consents.map((item) =>
      item.membershipId.equals(input.membershipId)
        ? { ...item, decision: consent, decidedAt: input.at }
        : item,
    );
    const rejected = input.decision === "reject";
    const unanimous = consents.every((item) => item.decision === "confirmed");
    const state: AgreementVersionState = rejected
      ? "rejected"
      : unanimous
        ? "active"
        : "proposed";
    return {
      ok: true,
      replayed: false,
      version: new AgreementVersion(
        this.id,
        this.agreementId,
        this.householdId,
        this.sequence,
        state,
        this.proposedByUserId,
        this.proposedAt,
        this.terms,
        unanimous && !rejected ? input.at : null,
        null,
        rejected ? input.at : null,
        consents,
      ),
    };
  }

  withdraw(
    actorId: Uuid,
    at: Date,
  ):
    | { ok: true; version: AgreementVersion; replayed: boolean }
    | { ok: false; error: "not-proposer" | "terminal" } {
    if (!actorId.equals(this.proposedByUserId))
      return { ok: false, error: "not-proposer" };
    if (this.state === "withdrawn")
      return { ok: true, version: this, replayed: true };
    if (this.state !== "proposed") return { ok: false, error: "terminal" };
    return {
      ok: true,
      replayed: false,
      version: new AgreementVersion(
        this.id,
        this.agreementId,
        this.householdId,
        this.sequence,
        "withdrawn",
        this.proposedByUserId,
        this.proposedAt,
        this.terms,
        null,
        null,
        at,
        this.consents,
      ),
    };
  }

  toJSON(): unknown {
    return {
      id: this.id.toString(),
      agreementId: this.agreementId.toString(),
      householdId: this.householdId.toString(),
      sequence: this.sequence,
      state: this.state,
      proposedByUserId: this.proposedByUserId.toString(),
      proposedAt: this.proposedAt.toISOString(),
      effectiveFrom: this.effectiveFrom?.toISOString() ?? null,
      effectiveUntil: this.effectiveUntil?.toISOString() ?? null,
      terminalAt: this.terminalAt?.toISOString() ?? null,
      terms: this.terms.toJSON(),
      consents: this.consents.map((consent) => ({
        membershipId: consent.membershipId.toString(),
        decision: consent.decision,
        decidedAt: consent.decidedAt?.toISOString() ?? null,
      })),
    };
  }
}

/** Agreement identity and version collection; Household does not own its terms. */
export class HouseholdAgreement extends AggregateRoot<Uuid> {
  readonly versions: readonly AgreementVersion[];
  private readonly blockedAtMs: number | null;

  constructor(
    id: Uuid,
    readonly householdId: Uuid,
    versions: readonly AgreementVersion[],
    readonly blocked: boolean,
    blockedAt: Date | null,
  ) {
    super(id);
    if (versions.some((version) => !version.agreementId.equals(id)))
      throw new RangeError(
        "Agreement history contains a version from another agreement",
      );
    const active = versions.filter((version) => version.state === "active");
    const pending = versions.filter((version) => version.state === "proposed");
    if (active.length > 1 || pending.length > 1)
      throw new RangeError(
        "Agreement can have at most one active and one pending version",
      );
    this.versions = Object.freeze([...versions]);
    if (blockedAt !== null && !Number.isFinite(blockedAt.getTime()))
      throw new RangeError("Agreement block time is invalid");
    this.blockedAtMs = blockedAt?.getTime() ?? null;
    Object.freeze(this);
  }

  get blockedAt(): Date | null {
    return this.blockedAtMs === null ? null : new Date(this.blockedAtMs);
  }

  get currentVersion(): AgreementVersion | null {
    return this.versions.find((version) => version.state === "active") ?? null;
  }

  get pendingVersion(): AgreementVersion | null {
    return (
      this.versions.find((version) => version.state === "proposed") ?? null
    );
  }

  propose(input: {
    versionId: Uuid;
    proposedByUserId: Uuid;
    terms: AgreementTerms;
    at: Date;
    expectedActiveVersionId: Uuid | null;
  }):
    | { ok: true; agreement: HouseholdAgreement; version: AgreementVersion }
    | { ok: false; error: "pending-proposal" | "conflict" } {
    if (this.pendingVersion) return { ok: false, error: "pending-proposal" };
    if (
      (this.currentVersion?.id ?? null)?.toString() !==
      (input.expectedActiveVersionId?.toString() ?? null)
    )
      return { ok: false, error: "conflict" };
    const sequence =
      Math.max(0, ...this.versions.map((version) => version.sequence)) + 1;
    const version = new AgreementVersion(
      input.versionId,
      this.id,
      this.householdId,
      sequence,
      "draft",
      input.proposedByUserId,
      input.at,
      input.terms,
    ).submit(input.at);
    return {
      ok: true,
      version,
      agreement: new HouseholdAgreement(
        this.id,
        this.householdId,
        [version, ...this.versions],
        this.blocked,
        this.blockedAt,
      ),
    };
  }

  decide(input: {
    versionId: Uuid;
    membershipId: Uuid;
    decision: "confirm" | "reject";
    at: Date;
  }):
    | {
        ok: true;
        agreement: HouseholdAgreement;
        version: AgreementVersion;
        activated: boolean;
        replayed: boolean;
      }
    | {
        ok: false;
        error:
          | "not-participant"
          | "terminal"
          | "already-decided"
          | "not-pending";
      } {
    const current = this.versions.find((version) =>
      version.id.equals(input.versionId),
    );
    if (!current) return { ok: false, error: "not-pending" };
    const decision = current.decide(input);
    if (!decision.ok) return decision;
    if (decision.replayed)
      return {
        ok: true,
        agreement: this,
        version: decision.version,
        activated: false,
        replayed: true,
      };
    if (current.state !== "proposed")
      return { ok: false, error: "not-pending" };
    const nextVersions = this.versions.map((version) => {
      if (!version.id.equals(input.versionId)) return version;
      return decision.version;
    });
    if (decision.version.state === "active") {
      const prior = this.currentVersion;
      if (prior && !prior.id.equals(input.versionId)) {
        const superseded = new AgreementVersion(
          prior.id,
          prior.agreementId,
          prior.householdId,
          prior.sequence,
          "superseded",
          prior.proposedByUserId,
          prior.proposedAt,
          prior.terms,
          prior.effectiveFrom,
          input.at,
          null,
          prior.consents,
        );
        const index = nextVersions.findIndex((version) =>
          version.id.equals(prior.id),
        );
        if (index >= 0) nextVersions[index] = superseded;
      }
    }
    const agreement = new HouseholdAgreement(
      this.id,
      this.householdId,
      nextVersions,
      this.blocked,
      this.blockedAt,
    );
    return {
      ok: true,
      agreement,
      version: decision.version,
      activated: decision.version.state === "active",
      replayed: false,
    };
  }

  withdraw(input: { versionId: Uuid; actorId: Uuid; at: Date }):
    | {
        ok: true;
        agreement: HouseholdAgreement;
        version: AgreementVersion;
        replayed: boolean;
      }
    | { ok: false; error: "not-proposer" | "terminal" | "not-pending" } {
    const current = this.versions.find((version) =>
      version.id.equals(input.versionId),
    );
    if (!current) return { ok: false, error: "not-pending" };
    const withdrawal = current.withdraw(input.actorId, input.at);
    if (!withdrawal.ok) return withdrawal;
    if (withdrawal.replayed)
      return {
        ok: true,
        agreement: this,
        version: withdrawal.version,
        replayed: true,
      };
    const versions = this.versions.map((version) =>
      version.id.equals(input.versionId) ? withdrawal.version : version,
    );
    return {
      ok: true,
      agreement: new HouseholdAgreement(
        this.id,
        this.householdId,
        versions,
        this.blocked,
        this.blockedAt,
      ),
      version: withdrawal.version,
      replayed: false,
    };
  }

  toJSON(): unknown {
    return {
      id: this.id.toString(),
      householdId: this.householdId.toString(),
      blocked: this.blocked,
      blockedAt: this.blockedAt?.toISOString() ?? null,
      versions: this.versions.map((version) => version.toJSON()),
    };
  }
}
