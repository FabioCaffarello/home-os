import { HouseholdId, HouseholdMembershipId } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { AggregateRoot, Entity, ValueObject } from "@home-os/kernel";
import { AgreementId } from "./agreement-id";
import { AgreementVersionId } from "./agreement-version-id";

export type AgreementVersionState =
  "draft" | "proposed" | "active" | "superseded" | "rejected" | "withdrawn";
export type AgreementConsent = "pending" | "confirmed" | "rejected";

/** A frozen participant entry for one exact HouseholdMembership period. */
export type AgreementParticipant = Readonly<{
  membershipId: HouseholdMembershipId;
  applicationUserId: ApplicationUserId;
  weightBasisPoints: number;
}>;

export type AgreementConsentRecord = Readonly<{
  membershipId: HouseholdMembershipId;
  decision: AgreementConsent;
  decidedAt: Date | null;
}>;

/** Version terms for shared expenses. Salary values are intentionally absent. */
export class AgreementTerms extends ValueObject {
  readonly participants: readonly AgreementParticipant[];

  static validateWeights(weights: readonly number[]): void {
    if (weights.length < 2)
      throw new RangeError("An agreement requires at least two participants");
    if (weights.length > 50)
      throw new RangeError("An agreement supports at most fifty participants");
    if (
      weights.some(
        (weight) =>
          !Number.isSafeInteger(weight) || weight < 1 || weight > 9999,
      )
    )
      throw new RangeError("Agreement weights must be 1 to 9999 basis points");
    if (weights.reduce((total, weight) => total + weight, 0) !== 10_000)
      throw new RangeError(
        "Agreement weights must total exactly 10000 basis points",
      );
  }

  constructor(participants: readonly AgreementParticipant[]) {
    super();
    AgreementTerms.validateWeights(
      participants.map((participant) => participant.weightBasisPoints),
    );
    const membershipIds = new Set<string>();
    const applicationUserIds = new Set<string>();
    for (const participant of participants) {
      if (
        !(participant.membershipId instanceof HouseholdMembershipId) ||
        !(participant.applicationUserId instanceof ApplicationUserId)
      )
        throw new TypeError("Agreement participant identity is inconsistent");
      const id = participant.membershipId.toString();
      if (membershipIds.has(id))
        throw new RangeError("Agreement membership periods must be unique");
      membershipIds.add(id);
      const userId = participant.applicationUserId.toString();
      if (applicationUserIds.has(userId))
        throw new RangeError("Agreement participants must be unique accounts");
      applicationUserIds.add(userId);
    }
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
export class AgreementVersion extends Entity<AgreementVersionId> {
  readonly proposedAtMs: number;
  readonly effectiveFromMs: number | null;
  readonly effectiveUntilMs: number | null;
  readonly terminalAtMs: number | null;
  private readonly consentRecords: readonly {
    membershipId: HouseholdMembershipId;
    decision: AgreementConsent;
    decidedAtMs: number | null;
  }[];

  private constructor(
    id: AgreementVersionId,
    readonly agreementId: AgreementId,
    readonly householdId: HouseholdId,
    readonly sequence: number,
    readonly state: AgreementVersionState,
    readonly proposedByUserId: ApplicationUserId,
    proposedAt: Date,
    readonly terms: AgreementTerms,
    effectiveFrom: Date | null = null,
    effectiveUntil: Date | null = null,
    terminalAt: Date | null = null,
    consents?: readonly AgreementConsentRecord[],
  ) {
    super(id);
    if (
      !(id instanceof AgreementVersionId) ||
      !(agreementId instanceof AgreementId) ||
      !(householdId instanceof HouseholdId) ||
      !(proposedByUserId instanceof ApplicationUserId)
    )
      throw new TypeError("Agreement version identity is inconsistent");
    if (
      state !== "draft" &&
      state !== "proposed" &&
      state !== "active" &&
      state !== "superseded" &&
      state !== "rejected" &&
      state !== "withdrawn"
    )
      throw new RangeError("Agreement version state is invalid");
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
    if (terminalAt !== null && terminalAt < proposedAt)
      throw new RangeError("Agreement terminal time precedes proposal time");
    const records =
      consents ??
      terms.participants.map((participant) => ({
        membershipId: participant.membershipId,
        decision: "pending" as const,
        decidedAt: null,
      }));
    if (
      records.length !== terms.participants.length ||
      new Set(records.map((record) => record.membershipId.toString())).size !==
        records.length ||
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
      if (!(record.membershipId instanceof HouseholdMembershipId))
        throw new TypeError("Agreement consent identity is inconsistent");
      if (record.decision === "pending" && record.decidedAt !== null)
        throw new RangeError(
          "Pending consent cannot have a decision timestamp",
        );
      if (
        record.decision !== "pending" &&
        (record.decidedAt === null ||
          !Number.isFinite(record.decidedAt.getTime()) ||
          record.decidedAt < proposedAt)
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
      terminalAt &&
      records.some(
        (record) => record.decidedAt && record.decidedAt > terminalAt,
      )
    )
      throw new RangeError("Agreement terminal time precedes consent");
    if (state === "rejected") {
      const rejections = records.filter(
        (record) => record.decision === "rejected",
      );
      if (
        rejections.length !== 1 ||
        terminalAt === null ||
        rejections[0]?.decidedAt?.getTime() !== terminalAt.getTime()
      )
        throw new RangeError(
          "Rejected agreement terminal evidence is inconsistent",
        );
    }
    if (
      (state === "draft" &&
        records.some((record) => record.decision !== "pending")) ||
      (state === "proposed" &&
        records.some((record) => record.decision === "rejected")) ||
      (["proposed", "withdrawn"].includes(state) &&
        records.every((record) => record.decision === "confirmed")) ||
      (state === "withdrawn" &&
        records.some((record) => record.decision === "rejected"))
    )
      throw new RangeError(
        "Agreement consent evidence does not match its state",
      );
    if (
      effectiveFrom !== null &&
      records.some(
        (record) =>
          record.decidedAt !== null && record.decidedAt > effectiveFrom,
      )
    )
      throw new RangeError("Agreement activation precedes participant consent");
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

  static draft(input: {
    id: AgreementVersionId;
    agreementId: AgreementId;
    householdId: HouseholdId;
    sequence: number;
    proposedByUserId: ApplicationUserId;
    proposedAt: Date;
    terms: AgreementTerms;
  }): AgreementVersion {
    return new AgreementVersion(
      input.id,
      input.agreementId,
      input.householdId,
      input.sequence,
      "draft",
      input.proposedByUserId,
      input.proposedAt,
      input.terms,
    );
  }

  /** Validates persisted state without dispatching a creation transition. */
  static reconstitute(input: {
    id: AgreementVersionId;
    agreementId: AgreementId;
    householdId: HouseholdId;
    sequence: number;
    state: AgreementVersionState;
    proposedByUserId: ApplicationUserId;
    proposedAt: Date;
    terms: AgreementTerms;
    effectiveFrom?: Date | null;
    effectiveUntil?: Date | null;
    terminalAt?: Date | null;
    consents?: readonly AgreementConsentRecord[];
  }): AgreementVersion {
    return new AgreementVersion(
      input.id,
      input.agreementId,
      input.householdId,
      input.sequence,
      input.state,
      input.proposedByUserId,
      input.proposedAt,
      input.terms,
      input.effectiveFrom ?? null,
      input.effectiveUntil ?? null,
      input.terminalAt ?? null,
      input.consents,
    );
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
    return AgreementVersion.reconstitute({
      id: this.id,
      agreementId: this.agreementId,
      householdId: this.householdId,
      sequence: this.sequence,
      state: "proposed",
      proposedByUserId: this.proposedByUserId,
      proposedAt: now,
      terms: this.terms,
    });
  }

  decide(input: {
    membershipId: HouseholdMembershipId;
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
      version: AgreementVersion.reconstitute({
        id: this.id,
        agreementId: this.agreementId,
        householdId: this.householdId,
        sequence: this.sequence,
        state,
        proposedByUserId: this.proposedByUserId,
        proposedAt: this.proposedAt,
        terms: this.terms,
        effectiveFrom: unanimous && !rejected ? input.at : null,
        terminalAt: rejected ? input.at : null,
        consents,
      }),
    };
  }

  withdraw(
    membershipId: HouseholdMembershipId,
    actorId: ApplicationUserId,
    at: Date,
  ):
    | { ok: true; version: AgreementVersion; replayed: boolean }
    | { ok: false; error: "not-participant" | "terminal" } {
    if (
      !this.terms.participants.some(
        (participant) =>
          participant.membershipId.equals(membershipId) &&
          participant.applicationUserId.equals(actorId),
      )
    )
      return { ok: false, error: "not-participant" };
    if (this.state === "withdrawn")
      return { ok: true, version: this, replayed: true };
    if (this.state !== "proposed") return { ok: false, error: "terminal" };
    return {
      ok: true,
      replayed: false,
      version: AgreementVersion.reconstitute({
        id: this.id,
        agreementId: this.agreementId,
        householdId: this.householdId,
        sequence: this.sequence,
        state: "withdrawn",
        proposedByUserId: this.proposedByUserId,
        proposedAt: this.proposedAt,
        terms: this.terms,
        terminalAt: at,
        consents: this.consents,
      }),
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
export class HouseholdAgreement extends AggregateRoot<AgreementId> {
  readonly versions: readonly AgreementVersion[];
  private readonly blockedAtMs: number | null;

  private constructor(
    id: AgreementId,
    readonly householdId: HouseholdId,
    versions: readonly AgreementVersion[],
    readonly blocked: boolean,
    blockedAt: Date | null,
  ) {
    super(id);
    if (!(id instanceof AgreementId) || !(householdId instanceof HouseholdId))
      throw new TypeError("Agreement identity is inconsistent");
    if (
      versions.some(
        (version) =>
          !version.agreementId.equals(id) ||
          !version.householdId.equals(householdId),
      )
    )
      throw new RangeError(
        "Agreement history contains a version from another agreement or Household",
      );
    if (
      new Set(versions.map((version) => version.id.toString())).size !==
        versions.length ||
      new Set(versions.map((version) => version.sequence)).size !==
        versions.length
    )
      throw new RangeError("Agreement version history contains duplicates");
    const active = versions.filter((version) => version.state === "active");
    const pending = versions.filter((version) => version.state === "proposed");
    if (active.length > 1 || pending.length > 1)
      throw new RangeError(
        "Agreement can have at most one active and one pending version",
      );
    this.versions = Object.freeze([...versions]);
    if (blockedAt !== null && !Number.isFinite(blockedAt.getTime()))
      throw new RangeError("Agreement block time is invalid");
    if ((blockedAt !== null) !== blocked)
      throw new RangeError("Agreement block state and timestamp disagree");
    this.blockedAtMs = blockedAt?.getTime() ?? null;
    Object.freeze(this);
  }

  /** Creates the empty aggregate that receives its first proposed version. */
  static create(id: AgreementId, householdId: HouseholdId): HouseholdAgreement {
    return new HouseholdAgreement(id, householdId, [], false, null);
  }

  /** Reconstitutes persisted history and validates aggregate-wide invariants. */
  static reconstitute(input: {
    id: AgreementId;
    householdId: HouseholdId;
    versions: readonly AgreementVersion[];
    blocked?: boolean;
    blockedAt?: Date | null;
  }): HouseholdAgreement {
    return new HouseholdAgreement(
      input.id,
      input.householdId,
      input.versions,
      input.blocked ?? false,
      input.blockedAt ?? null,
    );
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
    versionId: AgreementVersionId;
    proposedByUserId: ApplicationUserId;
    terms: AgreementTerms;
    at: Date;
    expectedActiveVersionId: AgreementVersionId | null;
  }):
    | { ok: true; agreement: HouseholdAgreement; version: AgreementVersion }
    | { ok: false; error: "pending-proposal" | "conflict" } {
    const pending = this.pendingVersion;
    if (pending) {
      if (
        pending.id.equals(input.versionId) &&
        pending.proposedByUserId.equals(input.proposedByUserId) &&
        pending.terms.equals(input.terms)
      )
        return { ok: true, agreement: this, version: pending };
      return { ok: false, error: "pending-proposal" };
    }
    if (
      (this.currentVersion?.id.toString() ?? null) !==
      (input.expectedActiveVersionId?.toString() ?? null)
    )
      return { ok: false, error: "conflict" };
    const sequence =
      Math.max(0, ...this.versions.map((version) => version.sequence)) + 1;
    const version = AgreementVersion.draft({
      id: input.versionId,
      agreementId: this.id,
      householdId: this.householdId,
      sequence,
      proposedByUserId: input.proposedByUserId,
      proposedAt: input.at,
      terms: input.terms,
    }).submit(input.at);
    return {
      ok: true,
      version,
      agreement: HouseholdAgreement.reconstitute({
        id: this.id,
        householdId: this.householdId,
        versions: [version, ...this.versions],
        blocked: this.blocked,
        blockedAt: this.blockedAt,
      }),
    };
  }

  decide(input: {
    versionId: AgreementVersionId;
    membershipId: HouseholdMembershipId;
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
        const superseded = AgreementVersion.reconstitute({
          id: prior.id,
          agreementId: prior.agreementId,
          householdId: prior.householdId,
          sequence: prior.sequence,
          state: "superseded",
          proposedByUserId: prior.proposedByUserId,
          proposedAt: prior.proposedAt,
          terms: prior.terms,
          effectiveFrom: prior.effectiveFrom,
          effectiveUntil:
            this.blockedAt && this.blockedAt < input.at
              ? this.blockedAt
              : input.at,
          consents: prior.consents,
        });
        const index = nextVersions.findIndex((version) =>
          version.id.equals(prior.id),
        );
        if (index >= 0) nextVersions[index] = superseded;
      }
    }
    const agreement = HouseholdAgreement.reconstitute({
      id: this.id,
      householdId: this.householdId,
      versions: nextVersions,
      blocked: decision.version.state !== "active" && this.blocked,
      blockedAt: decision.version.state === "active" ? null : this.blockedAt,
    });
    return {
      ok: true,
      agreement,
      version: decision.version,
      activated: decision.version.state === "active",
      replayed: false,
    };
  }

  withdraw(input: {
    versionId: AgreementVersionId;
    membershipId: HouseholdMembershipId;
    actorId: ApplicationUserId;
    at: Date;
  }):
    | {
        ok: true;
        agreement: HouseholdAgreement;
        version: AgreementVersion;
        replayed: boolean;
      }
    | { ok: false; error: "not-participant" | "terminal" | "not-pending" } {
    const current = this.versions.find((version) =>
      version.id.equals(input.versionId),
    );
    if (!current) return { ok: false, error: "not-pending" };
    const withdrawal = current.withdraw(
      input.membershipId,
      input.actorId,
      input.at,
    );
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
      agreement: HouseholdAgreement.reconstitute({
        id: this.id,
        householdId: this.householdId,
        versions,
        blocked: this.blocked,
        blockedAt: this.blockedAt,
      }),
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
