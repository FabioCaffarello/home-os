import type {
  HouseholdAdmissionCommandRepository,
  HouseholdAdmissionMembershipRepository,
  HouseholdMembership,
  HouseholdMembershipId,
} from "@home-os/core/household";
import {
  HouseholdId,
  HouseholdInvitation,
  HouseholdInvitationId,
  InvitationSecretDigest,
} from "@home-os/core/household";
import type { ApplicationUserId as UserId } from "@home-os/core/identity";
import { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";
import { persistedMembership } from "./postgres-households";

type DecisionPayload = {
  staleFacts: unknown;
  actorActive: unknown;
  applicantActive: unknown;
  invitation: null | {
    id: unknown;
    householdId: unknown;
    issuerId: unknown;
    claimantId: unknown;
    secretDigest: unknown;
    state: unknown;
    issuedAt: unknown;
    expiresAt: unknown;
    claimedAt: unknown;
    decidedAt: unknown;
    decidedBy: unknown;
  };
  administratorMembership: null | {
    id: unknown;
    householdId: unknown;
    applicationUserId: unknown;
    role: unknown;
    roleVersion: unknown;
    selected: unknown;
    createdAt: unknown;
  };
  applicantMemberships: Array<{
    id: unknown;
    householdId: unknown;
    applicationUserId: unknown;
    role: unknown;
    roleVersion: unknown;
    selected: unknown;
    createdAt: unknown;
  }>;
};

function mapInvitation(
  payload: NonNullable<DecisionPayload["invitation"]>,
): HouseholdInvitation {
  try {
    const state = String(payload.state);
    if (
      ![
        "issued",
        "claimed",
        "approved",
        "rejected",
        "revoked",
        "withdrawn",
      ].includes(state)
    )
      throw new Error("Invalid persisted invitation state");
    const requestLifecycle =
      state === "claimed"
        ? "pending"
        : state === "approved" || state === "rejected" || state === "withdrawn"
          ? state
          : null;
    return HouseholdInvitation.reconstitute({
      id: new HouseholdInvitationId(String(payload.id)),
      householdId: new HouseholdId(String(payload.householdId)),
      issuerId: new ApplicationUserId(String(payload.issuerId)),
      secretDigest: new InvitationSecretDigest(String(payload.secretDigest)),
      issuedAt: new Date(String(payload.issuedAt)),
      expiresAt: new Date(String(payload.expiresAt)),
      invitationLifecycle:
        state === "issued"
          ? "issued"
          : state === "revoked"
            ? "revoked"
            : "claimed",
      requestLifecycle,
      claimantId: payload.claimantId
        ? new ApplicationUserId(String(payload.claimantId))
        : null,
      claimedAt: payload.claimedAt ? new Date(String(payload.claimedAt)) : null,
      decidedAt: payload.decidedAt ? new Date(String(payload.decidedAt)) : null,
      decidedBy: payload.decidedBy
        ? new ApplicationUserId(String(payload.decidedBy))
        : null,
    });
  } catch (cause) {
    throw new PersistedStateError("HouseholdInvitation", { cause });
  }
}

function mapMembership(
  row: NonNullable<DecisionPayload["administratorMembership"]>,
): HouseholdMembership {
  return persistedMembership({
    id: String(row.id),
    householdId: String(row.householdId),
    applicationUserId: String(row.applicationUserId),
    role: row.role,
    roleVersion: row.roleVersion,
    selected: row.selected,
    createdAt: String(row.createdAt),
    endedAt: null,
    endedByUserId: null,
    endReason: null,
  });
}

/** Transaction-bound admission facts and conditional transition persistence. */
export class PostgresHouseholdAdmissionCommandRepository
  implements HouseholdAdmissionCommandRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async lockForIssue(input: {
    actorUserId: UserId;
    householdId: HouseholdId;
    requestKey: string;
  }) {
    const rows = await this.database.execute<{
      facts: {
        actorActive: unknown;
        administratorMembership: DecisionPayload["administratorMembership"];
        replay: DecisionPayload["invitation"];
      };
    }>(sql`
      select public.lock_household_invitation_issue_facts_from_core(
        ${input.actorUserId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        ${input.requestKey}::uuid
      ) as facts
    `);
    const facts = rows.rows[0]?.facts;
    if (!facts || typeof facts.actorActive !== "boolean")
      throw new PersistedStateError("HouseholdInvitationIssueFacts");
    return {
      actorActive: facts.actorActive,
      administratorMembership: facts.administratorMembership
        ? mapMembership(facts.administratorMembership)
        : null,
      replay: facts.replay ? mapInvitation(facts.replay) : null,
    };
  }

  async persistIssue(input: {
    actorUserId: UserId;
    householdId: HouseholdId;
    requestKey: string;
    invitation: HouseholdInvitation;
  }) {
    const rows = await this.database.execute<{ persisted: boolean }>(sql`
      select public.persist_household_invitation_issue_from_core(
        ${input.actorUserId.toString()}::uuid,
        ${input.householdId.toString()}::uuid,
        ${input.invitation.id.toString()}::uuid,
        ${input.requestKey}::uuid,
        ${input.invitation.secretDigest?.value ?? ""},
        ${input.invitation.issuedAt}::timestamptz,
        ${input.invitation.expiresAt}::timestamptz
      ) as persisted
    `);
    return rows.rows[0]?.persisted === true;
  }

  async lockForClaim(input: {
    actorUserId: UserId;
    secretDigest: string;
    now: Date;
  }) {
    const rows = await this.database.execute<{
      facts: {
        actorActive: unknown;
        invitation: DecisionPayload["invitation"];
        applicantMemberships: DecisionPayload["applicantMemberships"];
        recentFailedClaims: unknown;
      };
    }>(sql`
      select public.lock_household_invitation_claim_facts_from_core(
        ${input.actorUserId.toString()}::uuid,
        ${input.secretDigest},
        ${input.now}::timestamptz
      ) as facts
    `);
    const facts = rows.rows[0]?.facts;
    if (
      !facts ||
      typeof facts.actorActive !== "boolean" ||
      !Array.isArray(facts.applicantMemberships) ||
      typeof facts.recentFailedClaims !== "number" ||
      !Number.isSafeInteger(facts.recentFailedClaims) ||
      facts.recentFailedClaims < 0
    )
      throw new PersistedStateError("HouseholdInvitationClaimFacts");
    return {
      actorActive: facts.actorActive,
      invitation: facts.invitation ? mapInvitation(facts.invitation) : null,
      applicantMemberships: facts.applicantMemberships.map(mapMembership),
      recentFailedClaims: facts.recentFailedClaims,
    };
  }

  async recordFailedClaim(input: { actorUserId: UserId; now: Date }) {
    await this.database.execute(sql`
      select public.record_household_invitation_claim_failure_from_core(
        ${input.actorUserId.toString()}::uuid, ${input.now}::timestamptz
      )
    `);
  }

  async persistClaim(input: {
    actorUserId: UserId;
    invitation: HouseholdInvitation;
    expectedState: "issued";
    now: Date;
  }) {
    return this.persistSimpleTransition({
      actorUserId: input.actorUserId,
      invitation: input.invitation,
      expectedState: input.expectedState,
      now: input.now,
    });
  }

  lockForMutation(input: {
    actorUserId: UserId;
    invitationId: HouseholdInvitationId;
  }) {
    return this.lockForDecision(input);
  }

  async persistTransition(input: {
    actorUserId: UserId;
    invitation: HouseholdInvitation;
    expectedState: "issued" | "claimed";
    now: Date;
  }) {
    return this.persistSimpleTransition(input);
  }

  private async persistSimpleTransition(input: {
    actorUserId: UserId;
    invitation: HouseholdInvitation;
    expectedState: "issued" | "claimed";
    now: Date;
  }) {
    const rows = await this.database.execute<{ persisted: boolean }>(sql`
      select public.persist_household_invitation_transition_from_core(
        ${input.actorUserId.toString()}::uuid,
        ${input.invitation.id.toString()}::uuid,
        ${input.expectedState}::text,
        ${input.invitation.state}::text,
        ${input.invitation.claimantId?.toString() ?? null}::uuid,
        ${input.now}::timestamptz,
        ${input.invitation.decidedBy?.toString() ?? null}::uuid
      ) as persisted
    `);
    return rows.rows[0]?.persisted === true;
  }

  async lockForDecision(input: {
    actorUserId: UserId;
    invitationId: HouseholdInvitationId;
  }) {
    const rows = await this.database.execute<{ facts: DecisionPayload }>(sql`
      select public.lock_household_admission_decision_from_core(
        ${input.actorUserId.toString()}::uuid,
        ${input.invitationId.toString()}::uuid
      ) as facts
    `);
    const facts = rows.rows[0]?.facts;
    if (
      !facts ||
      typeof facts.staleFacts !== "boolean" ||
      typeof facts.actorActive !== "boolean" ||
      typeof facts.applicantActive !== "boolean" ||
      !Array.isArray(facts.applicantMemberships)
    )
      throw new PersistedStateError("HouseholdAdmissionDecisionFacts");
    return {
      staleFacts: facts.staleFacts,
      actorActive: facts.actorActive,
      applicantActive: facts.applicantActive,
      invitation: facts.invitation ? mapInvitation(facts.invitation) : null,
      administratorMembership: facts.administratorMembership
        ? mapMembership(facts.administratorMembership)
        : null,
      applicantMemberships: facts.applicantMemberships.map(mapMembership),
    };
  }

  async persistDecision(input: {
    actorUserId: UserId;
    invitation: HouseholdInvitation;
    expectedState: "claimed";
    createdMembershipId: HouseholdMembershipId | null;
  }) {
    const rows = await this.database.execute<{ persisted: boolean }>(sql`
      select public.persist_household_admission_decision_from_core(
        ${input.actorUserId.toString()}::uuid,
        ${input.invitation.id.toString()}::uuid,
        ${input.expectedState}::text,
        ${input.invitation.state}::text,
        ${input.invitation.decidedAt},
        ${input.invitation.decidedBy?.toString() ?? null}::uuid,
        ${input.createdMembershipId?.toString() ?? null}::uuid
      ) as persisted
    `);
    return rows.rows[0]?.persisted === true;
  }
}

/** Household-owned, exact new-membership insert inside the Admission Unit of Work. */
export class PostgresHouseholdAdmissionMembershipRepository
  implements HouseholdAdmissionMembershipRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async addAdmissionMembership(membership: HouseholdMembership) {
    const rows = await this.database.execute<{ id: string }>(sql`
      insert into public.household_membership (
        id, household_id, application_user_id, role, role_version,
        is_selected, created_at, ended_at, ended_by_user_id, end_reason,
        creation_request_key
      ) values (
        ${membership.id.toString()}::uuid,
        ${membership.householdId.toString()}::uuid,
        ${membership.applicationUserId.toString()}::uuid,
        ${membership.role}::text, ${membership.roleVersion}::integer,
        ${membership.selected}::boolean, ${membership.createdAt}::timestamptz,
        null, null, null, null
      ) returning id::text as id
    `);
    return rows.rows[0]?.id === membership.id.toString();
  }
}
