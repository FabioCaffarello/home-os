import type {
  AgreementDecisionResult,
  AgreementError,
  AgreementParticipant,
  AgreementTerms,
  AgreementVersion,
  HouseholdAgreement,
  HouseholdAgreementRepository,
} from "@home-os/core/agreements";
import {
  HouseholdAgreement as Agreement,
  AgreementTerms as Terms,
  AgreementVersion as Version,
} from "@home-os/core/agreements";
import { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";

type Database = Parameters<
  HouseholdAgreementRepository["propose"]
>[0] extends never
  ? never
  : import("drizzle-orm/node-postgres").NodePgDatabase;

type ParticipantRow = {
  membershipId: string;
  applicationUserId: string;
  weightBasisPoints: number;
  consent: "pending" | "confirmed" | "rejected";
  decidedAt: string | null;
};
type VersionRow = {
  id: string;
  agreementId: string;
  householdId: string;
  version: number;
  state: "proposed" | "active" | "superseded" | "rejected" | "withdrawn";
  proposedByUserId: string;
  proposedAt: string;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  terminalAt: string | null;
  participants: ParticipantRow[];
};
type AgreementRow = {
  householdId: string;
  blocked: boolean;
  blockedAt: string | null;
  versions: VersionRow[];
};

function date(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

function versionFromRow(row: VersionRow): AgreementVersion {
  const participants: AgreementParticipant[] = row.participants.map(
    (participant) => ({
      membershipId: new Uuid(participant.membershipId),
      applicationUserId: new Uuid(participant.applicationUserId),
      weightBasisPoints: participant.weightBasisPoints,
    }),
  );
  const terms: AgreementTerms = new Terms(participants);
  return new Version(
    new Uuid(row.id),
    new Uuid(row.agreementId),
    new Uuid(row.householdId),
    row.version,
    row.state,
    new Uuid(row.proposedByUserId),
    new Date(row.proposedAt),
    terms,
    date(row.effectiveFrom),
    date(row.effectiveUntil),
    date(row.terminalAt),
    row.participants.map((participant) => ({
      membershipId: new Uuid(participant.membershipId),
      decision: participant.consent,
      decidedAt: date(participant.decidedAt),
    })),
  );
}

function agreementFromRow(row: AgreementRow): HouseholdAgreement | null {
  if (row.versions.length === 0) return null;
  const versions = row.versions.map(versionFromRow);
  const firstVersion = versions[0];
  if (!firstVersion) return null;
  return new Agreement(
    firstVersion.agreementId,
    new Uuid(row.householdId),
    versions,
    row.blocked,
    date(row.blockedAt),
  );
}

function mapError(value: string): AgreementError | null {
  if (value === "account-inactive") return value;
  if (value === "not-authorized") return value;
  if (value === "not-participant") return value;
  if (value === "not-selected") return value;
  if (value === "membership-ended") return value;
  if (value === "conflict") return value;
  if (value === "pending-proposal") return value;
  if (value === "terminal") return value;
  if (value === "invalid-terms") return value;
  return null;
}

export class PostgresHouseholdAgreementRepository
  implements HouseholdAgreementRepository
{
  constructor(private readonly database: Database) {}

  async propose(input: Parameters<HouseholdAgreementRepository["propose"]>[0]) {
    const participants = input.participants.map((participant) => ({
      membershipId: participant.membershipId.toString(),
      weightBasisPoints: participant.weightBasisPoints,
    }));
    let outcome: string;
    try {
      const result = await this.database.execute(sql`
        select public.propose_household_agreement(
          ${input.actorId.toString()}::uuid,
          ${input.householdId.toString()}::uuid,
          ${input.agreementId.toString()}::uuid,
          ${input.versionId.toString()}::uuid,
          ${input.expectedActiveVersionId?.toString() ?? null}::uuid,
          ${JSON.stringify(participants)}::jsonb,
          ${input.now.toISOString()}::timestamptz
        ) as outcome
      `);
      outcome = String(result.rows[0]?.outcome ?? "unavailable");
    } catch {
      const read = await this.listForSelectedHousehold(input.actorId);
      const replay =
        read.status === "available"
          ? read.agreement?.pendingVersion
          : undefined;
      if (
        replay?.id.equals(input.versionId) &&
        replay.proposedByUserId.equals(input.actorId)
      )
        return { ok: true as const, value: replay };
      return { ok: false as const, error: "conflict" as const };
    }
    const error = mapError(outcome);
    if (error && error !== "conflict" && error !== "pending-proposal")
      return { ok: false as const, error };
    if (outcome !== "proposed" && outcome !== "replayed") {
      const read = await this.listForSelectedHousehold(input.actorId);
      const replay =
        read.status === "available"
          ? read.agreement?.versions.find((version) =>
              version.id.equals(input.versionId),
            )
          : undefined;
      if (replay?.proposedByUserId.equals(input.actorId))
        return { ok: true as const, value: replay };
      return { ok: false as const, error: error ?? ("conflict" as const) };
    }
    const read = await this.listForSelectedHousehold(input.actorId);
    if (read.status !== "available" || !read.agreement?.pendingVersion)
      return { ok: false as const, error: "conflict" as const };
    return { ok: true as const, value: read.agreement.pendingVersion };
  }

  async decide(
    input: Parameters<HouseholdAgreementRepository["decide"]>[0],
  ): Promise<
    import("@home-os/kernel").Result<AgreementDecisionResult, AgreementError>
  > {
    const result = await this.database.execute(sql`
      select public.decide_household_agreement(
        ${input.actorId.toString()}::uuid,
        ${input.versionId.toString()}::uuid,
        ${input.decision},
        ${input.now.toISOString()}::timestamptz
      ) as outcome
    `);
    const outcome = String(result.rows[0]?.outcome ?? "unavailable");
    const error = mapError(outcome);
    if (error) return { ok: false, error };
    if (!["confirmed", "activated", "rejected", "replayed"].includes(outcome))
      return { ok: false, error: "conflict" };
    const read = await this.listForSelectedHousehold(input.actorId);
    const version =
      read.status === "available"
        ? read.agreement?.versions.find((item) =>
            item.id.equals(input.versionId),
          )
        : undefined;
    if (!version) return { ok: false, error: "conflict" };
    return {
      ok: true,
      value: {
        version,
        activated: outcome === "activated",
        replayed: outcome === "replayed",
      },
    };
  }

  async withdraw(
    input: Parameters<HouseholdAgreementRepository["withdraw"]>[0],
  ) {
    const result = await this.database.execute(sql`
      select public.withdraw_household_agreement_proposal(
        ${input.actorId.toString()}::uuid,
        ${input.versionId.toString()}::uuid,
        ${input.now.toISOString()}::timestamptz
      ) as outcome
    `);
    const outcome = String(result.rows[0]?.outcome ?? "unavailable");
    const error = mapError(outcome);
    if (error) return { ok: false as const, error };
    if (outcome !== "withdrawn" && outcome !== "replayed")
      return { ok: false as const, error: "conflict" as const };
    const read = await this.listForSelectedHousehold(input.actorId);
    const version =
      read.status === "available"
        ? read.agreement?.versions.find((item) =>
            item.id.equals(input.versionId),
          )
        : undefined;
    return version
      ? { ok: true as const, value: version }
      : { ok: false as const, error: "conflict" as const };
  }

  async listForSelectedHousehold(actorId: Uuid) {
    const result = await this.database.execute(sql`
      select public.list_my_household_agreements(${actorId.toString()}::uuid) as agreement
    `);
    const row = result.rows[0]?.agreement as AgreementRow | null | undefined;
    if (!row) return { status: "not-authorized" as const };
    return {
      status: "available" as const,
      householdId: new Uuid(row.householdId),
      agreement: agreementFromRow(row),
    };
  }
}
