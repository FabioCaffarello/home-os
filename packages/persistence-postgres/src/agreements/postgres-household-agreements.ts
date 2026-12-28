import {
  type AgreementConsent,
  type AgreementDecisionFacts,
  AgreementId,
  type AgreementMembershipFact,
  type AgreementProposalFacts,
  AgreementTerms,
  AgreementVersion,
  AgreementVersionId,
  HouseholdAgreement,
  type HouseholdAgreementCommandRepository,
  type HouseholdAgreementRepository,
} from "@home-os/core/agreements";
import {
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  type HouseholdRole,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Expected a persisted object");
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0)
    throw new TypeError("Expected persisted text");
  return value;
}

function date(value: unknown, nullable = false): Date | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" && !(value instanceof Date))
    throw new TypeError("Expected persisted timestamp");
  const result = value instanceof Date ? new Date(value) : new Date(value);
  if (!Number.isFinite(result.getTime()))
    throw new TypeError("Persisted timestamp is invalid");
  return result;
}

function state(value: unknown): AgreementConsent {
  if (value === "pending" || value === "confirmed" || value === "rejected")
    return value;
  throw new TypeError("Persisted agreement consent is invalid");
}

function membership(value: unknown): HouseholdMembership {
  const row = record(value);
  const role = row.role;
  if (role !== "administrator" && role !== "member")
    throw new TypeError("Persisted Household role is invalid");
  const endedAt = date(row.endedAt, true);
  if (typeof row.selected !== "boolean")
    throw new TypeError("Persisted Household selection state is invalid");
  const createdAt = date(row.createdAt);
  if (!createdAt)
    throw new TypeError(
      "Persisted Household membership creation time is invalid",
    );
  const endedBy = row.endedByUserId;
  const endReason = row.endReason;
  return HouseholdMembership.reconstitute({
    id: new HouseholdMembershipId(text(row.id)),
    householdId: new HouseholdId(text(row.householdId)),
    applicationUserId: new ApplicationUserId(text(row.applicationUserId)),
    role: role as HouseholdRole,
    roleVersion: Number(row.roleVersion),
    selected: row.selected,
    createdAt,
    endedAt,
    endedByUserId:
      endedBy === null ? null : new ApplicationUserId(text(endedBy)),
    endReason:
      endReason === null
        ? null
        : endReason === "admin-removed" || endReason === "voluntary-exit"
          ? endReason
          : ("invalid" as never),
  });
}

function agreement(value: unknown): HouseholdAgreement | null {
  if (value === null) return null;
  try {
    const row = record(value);
    if (typeof row.blocked !== "boolean" || !Array.isArray(row.versions))
      throw new TypeError("Persisted agreement projection is incomplete");
    const versions = row.versions.map((raw) => {
      const version = record(raw);
      if (!Array.isArray(version.participants))
        throw new TypeError("Persisted agreement participants are invalid");
      const participants = version.participants.map((rawParticipant) => {
        const participant = record(rawParticipant);
        const weightBasisPoints = Number(participant.weightBasisPoints);
        if (!Number.isSafeInteger(weightBasisPoints))
          throw new TypeError("Persisted agreement weight is invalid");
        return {
          membershipId: new HouseholdMembershipId(
            text(participant.membershipId),
          ),
          applicationUserId: new ApplicationUserId(
            text(participant.applicationUserId),
          ),
          weightBasisPoints,
          decision: state(participant.consent),
          decidedAt: date(participant.decidedAt, true),
        };
      });
      const terms = new AgreementTerms(
        participants.map(
          ({ membershipId, applicationUserId, weightBasisPoints }) => ({
            membershipId,
            applicationUserId,
            weightBasisPoints,
          }),
        ),
      );
      const versionState = text(version.state);
      if (
        versionState !== "proposed" &&
        versionState !== "active" &&
        versionState !== "superseded" &&
        versionState !== "rejected" &&
        versionState !== "withdrawn"
      )
        throw new TypeError("Persisted agreement lifecycle state is invalid");
      const proposedAt = date(version.proposedAt);
      if (!proposedAt)
        throw new TypeError("Persisted agreement proposal time is invalid");
      return AgreementVersion.reconstitute({
        id: new AgreementVersionId(text(version.id)),
        agreementId: new AgreementId(text(version.agreementId)),
        householdId: new HouseholdId(text(version.householdId)),
        sequence: Number(version.version),
        state: versionState,
        proposedByUserId: new ApplicationUserId(text(version.proposedByUserId)),
        proposedAt,
        terms,
        effectiveFrom: date(version.effectiveFrom, true),
        effectiveUntil: date(version.effectiveUntil, true),
        terminalAt: date(version.terminalAt, true),
        consents: participants.map((participant) => ({
          membershipId: participant.membershipId,
          decision: participant.decision,
          decidedAt: participant.decidedAt,
        })),
      });
    });
    const firstVersion = versions[0];
    if (!firstVersion) return null;
    return HouseholdAgreement.reconstitute({
      id: firstVersion.agreementId,
      householdId: new HouseholdId(text(row.householdId)),
      versions,
      blocked: row.blocked,
      blockedAt: date(row.blockedAt, true),
    });
  } catch (cause) {
    throw new PersistedStateError("HouseholdAgreement", { cause });
  }
}

function membershipFacts(value: unknown): Map<string, AgreementMembershipFact> {
  if (!Array.isArray(value))
    throw new PersistedStateError("HouseholdAgreementMembershipFacts");
  const facts = new Map<string, AgreementMembershipFact>();
  try {
    for (const raw of value) {
      const row = record(raw);
      const mapped =
        row.membership === null ? null : membership(row.membership);
      const accountActive = row.accountActive;
      if (typeof accountActive !== "boolean")
        throw new TypeError("Persisted active-account fact is invalid");
      const key = text(row.membershipId);
      if (facts.has(key) || (mapped && mapped.id.toString() !== key))
        throw new TypeError("Persisted membership facts are inconsistent");
      facts.set(key, { membership: mapped, accountActive });
    }
    return facts;
  } catch (cause) {
    throw new PersistedStateError("HouseholdAgreementMembershipFacts", {
      cause,
    });
  }
}

function facts(value: unknown): {
  actorActive: boolean;
  memberships: Map<string, AgreementMembershipFact>;
  agreement: HouseholdAgreement | null;
} {
  try {
    const row = record(value);
    if (typeof row.actorActive !== "boolean")
      throw new TypeError("Persisted actor state is invalid");
    return {
      actorActive: row.actorActive,
      memberships: membershipFacts(row.memberships),
      agreement: agreement(row.agreement),
    };
  } catch (cause) {
    if (cause instanceof PersistedStateError) throw cause;
    throw new PersistedStateError("HouseholdAgreementCommandFacts", { cause });
  }
}

export class PostgresHouseholdAgreementRepository
  implements HouseholdAgreementRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async listForSelectedHousehold(actorId: ApplicationUserId) {
    const result = await this.database.execute(sql`
      select public.list_my_household_agreements(${actorId.toString()}::uuid) as agreement
    `);
    const row = result.rows[0]?.agreement;
    if (row === null || row === undefined)
      return { status: "not-authorized" as const };
    try {
      const projection = record(row);
      return {
        status: "available" as const,
        householdId: new HouseholdId(text(projection.householdId)),
        agreement: agreement(projection),
      };
    } catch (cause) {
      throw new PersistedStateError("HouseholdAgreementQuery", { cause });
    }
  }
}

/** Uses only transaction-bound lock/fact and scoped write capabilities. */
export class PostgresHouseholdAgreementCommandRepository
  implements HouseholdAgreementCommandRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async lockForProposal(
    input: Parameters<
      HouseholdAgreementCommandRepository["lockForProposal"]
    >[0],
  ): Promise<AgreementProposalFacts> {
    const result = await this.database.execute(sql`
      select public.lock_household_agreement_proposal_facts_from_core(
        ${input.actorId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        (SELECT coalesce(array_agg(entry.value::uuid), ARRAY[]::uuid[])
           FROM jsonb_array_elements_text(${JSON.stringify(input.participantIds.map((id) => id.toString()))}::jsonb) AS entry(value))
      ) as facts
    `);
    const locked = facts(result.rows[0]?.facts);
    const projection = record(result.rows[0]?.facts);
    if (typeof projection.agreementExists !== "boolean")
      throw new PersistedStateError("HouseholdAgreementProposalFacts");
    return {
      ...locked,
      actorNotSelected: projection.actorNotSelected === true,
      actorExcluded: projection.actorExcluded === true,
      agreementExists: projection.agreementExists,
    };
  }

  async persistProposal(
    input: Parameters<
      HouseholdAgreementCommandRepository["persistProposal"]
    >[0],
  ) {
    const version = input.agreement.pendingVersion;
    if (!version) return false;
    const participants = version.terms.participants.map((participant) => ({
      membershipId: participant.membershipId.toString(),
      applicationUserId: participant.applicationUserId.toString(),
      weightBasisPoints: participant.weightBasisPoints,
    }));
    const result = await this.database.execute(sql`
      select public.persist_household_agreement_proposal_from_core(
        ${input.actorId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        ${input.agreement.id.toString()}::uuid,
        ${version.id.toString()}::uuid,
        ${input.expectedActiveVersionId?.toString() ?? null}::uuid,
        ${version.sequence}::integer,
        ${version.proposedAt.toISOString()}::timestamptz,
        ${JSON.stringify(participants)}::jsonb
      ) as persisted
    `);
    return result.rows[0]?.persisted === true;
  }

  async lockForDecision(
    input: Parameters<
      HouseholdAgreementCommandRepository["lockForDecision"]
    >[0],
  ): Promise<AgreementDecisionFacts> {
    const result = await this.database.execute(sql`
      select public.lock_household_agreement_decision_facts_from_core(
        ${input.actorId.toString()}::uuid,
        ${input.versionId.toString()}::uuid
      ) as facts
    `);
    const locked = facts(result.rows[0]?.facts);
    const projection = record(result.rows[0]?.facts);
    if (typeof projection.actorWasParticipant !== "boolean")
      throw new PersistedStateError("HouseholdAgreementDecisionFacts");
    return {
      ...locked,
      actorNotSelected: projection.actorNotSelected === true,
      actorWasParticipant: projection.actorWasParticipant,
    };
  }

  // Revalidate even for direct repository calls without an earlier lock in this UoW.
  private async lockExpected(
    input: Parameters<
      HouseholdAgreementCommandRepository["persistDecision"]
    >[0],
  ) {
    const { agreement } = await this.lockForDecision({
      actorId: input.actorId,
      versionId: input.expectedVersion.id,
    });
    const current = agreement?.pendingVersion;
    return current &&
      JSON.stringify(current.toJSON()) ===
        JSON.stringify(input.expectedVersion.toJSON())
      ? agreement
      : null;
  }

  async persistDecision(
    input: Parameters<
      HouseholdAgreementCommandRepository["persistDecision"]
    >[0],
  ) {
    const next = input.agreement.versions.find((version) =>
      version.id.equals(input.expectedVersion.id),
    );
    if (!next) return false;
    const locked = await this.lockExpected(input);
    if (!locked) return false;
    const consent = next.consents.find((item) =>
      input.expectedVersion.terms.participants.some(
        (participant) =>
          participant.membershipId.equals(item.membershipId) &&
          participant.applicationUserId.equals(input.actorId),
      ),
    );
    const prior = input.agreement.versions.find(
      (version) =>
        version.state === "superseded" &&
        locked.currentVersion?.id.equals(version.id),
    );
    if (!consent || consent.decision === "pending") return false;
    const result = await this.database.execute(sql`
      select public.persist_household_agreement_decision_from_core(
        ${input.actorId.toString()}::uuid,
        ${input.expectedVersion.id.toString()}::uuid,
        ${input.expectedVersion.state}::text,
        ${consent.membershipId.toString()}::uuid,
        ${consent.decision}::text,
        ${consent.decidedAt?.toISOString() ?? null}::timestamptz,
        ${next.state}::text,
        ${next.effectiveFrom?.toISOString() ?? null}::timestamptz,
        ${next.terminalAt?.toISOString() ?? null}::timestamptz,
        ${prior?.id.toString() ?? null}::uuid,
        ${prior?.effectiveUntil?.toISOString() ?? null}::timestamptz
      ) as persisted
    `);
    return result.rows[0]?.persisted === true;
  }

  async persistWithdrawal(
    input: Parameters<
      HouseholdAgreementCommandRepository["persistWithdrawal"]
    >[0],
  ) {
    const next = input.agreement.versions.find((version) =>
      version.id.equals(input.expectedVersion.id),
    );
    if (next?.state !== "withdrawn" || !(await this.lockExpected(input)))
      return false;
    const result = await this.database.execute(sql`
      select public.persist_household_agreement_withdrawal_from_core(
        ${input.actorId.toString()}::uuid,
        ${input.expectedVersion.id.toString()}::uuid,
        ${input.membershipId.toString()}::uuid,
        ${input.expectedVersion.state}::text,
        ${next.terminalAt?.toISOString() ?? null}::timestamptz
      ) as persisted
    `);
    return result.rows[0]?.persisted === true;
  }
}
