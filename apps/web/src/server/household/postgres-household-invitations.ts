import type { HouseholdInvitationRepository } from "@home-os/core/household";
import { HouseholdInvitation } from "@home-os/core/household";
import type { openDatabase } from "@home-os/database";
import { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";

type Database = ReturnType<typeof openDatabase>["db"];
type Row = {
  invitation_id: string;
  household_id?: string | null;
  issuer_user_id?: string | null;
  claimant_user_id?: string | null;
  state: string;
  issued_at: Date | string;
  expires_at: Date | string;
  claimed_at: Date | string | null;
  decided_at: Date | string | null;
  decided_by_user_id: string | null;
};

function date(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function invitation(row: Row, digest: string | null = null) {
  if (!row.household_id || !row.issuer_user_id)
    throw new Error("Household invitation response is incomplete");
  const state =
    row.state === "expired"
      ? row.claimed_at === null
        ? "issued"
        : "claimed"
      : row.state;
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
    throw new Error("Household invitation response has an invalid state");
  return new HouseholdInvitation(
    new Uuid(row.invitation_id),
    new Uuid(row.household_id),
    new Uuid(row.issuer_user_id),
    digest,
    date(row.issued_at),
    date(row.expires_at),
    state as ConstructorParameters<typeof HouseholdInvitation>[6],
    row.claimant_user_id ? new Uuid(row.claimant_user_id) : null,
    row.claimed_at ? date(row.claimed_at) : null,
    row.decided_at ? date(row.decided_at) : null,
    row.decided_by_user_id ? new Uuid(row.decided_by_user_id) : null,
  );
}

function result<T>(value: T) {
  return { ok: true as const, value };
}

function mapAdmissionError(
  value: string,
):
  | "account-inactive"
  | "not-authorized"
  | "not-eligible"
  | "selection-conflict"
  | "conflict"
  | "expired"
  | "already-claimed"
  | "terminal"
  | "not-pending"
  | "requester-inactive"
  | "unavailable" {
  if (value === "account-inactive") return "account-inactive";
  if (value === "not-eligible") return "not-eligible";
  if (["membership-conflict", "selection-conflict", "conflict"].includes(value))
    return "conflict";
  if (value === "expired") return "expired";
  if (value === "already-claimed") return "already-claimed";
  if (value === "terminal") return "terminal";
  if (value === "not-pending") return "not-pending";
  if (value === "requester-inactive") return "requester-inactive";
  if (value === "not-authorized") return "not-authorized";
  return "unavailable";
}

/** Persistence adapter exposes only migration-owned, operation-specific capabilities. */
export class PostgresHouseholdInvitationRepository
  implements HouseholdInvitationRepository
{
  constructor(private readonly database: Database) {}

  async issueForSelectedHousehold(input: {
    applicationUserId: Uuid;
    householdId: Uuid;
    id: Uuid;
    requestKey: Uuid;
    secretDigest: string;
    issuedAt: Date;
    expiresAt: Date;
  }) {
    const rows = await this.database.execute<{
      outcome: string;
      invitation_id: string | null;
      household_id: string | null;
      issued_at: Date | string | null;
      expires_at: Date | string | null;
    }>(sql`
      select outcome, invitation_id::text as invitation_id,
             household_id::text as household_id, issued_at, expires_at
        from public.issue_household_invitation(
          ${input.applicationUserId.toString()}::uuid,
          ${input.householdId.toString()}::uuid,
          ${input.id.toString()}::uuid,
          ${input.requestKey.toString()}::uuid,
          ${input.secretDigest},
          ${input.issuedAt}
        )
    `);
    const row = rows.rows[0];
    if (
      !row?.outcome ||
      !row.household_id ||
      !row.invitation_id ||
      !row.issued_at ||
      !row.expires_at
    )
      return {
        ok: false as const,
        error: mapAdmissionError(row?.outcome ?? "unavailable"),
      };
    if (row.outcome !== "issued" && row.outcome !== "replayed")
      return { ok: false as const, error: mapAdmissionError(row.outcome) };
    return result({
      invitation: new HouseholdInvitation(
        new Uuid(row.invitation_id),
        new Uuid(row.household_id),
        input.applicationUserId,
        row.outcome === "issued" ? input.secretDigest : null,
        date(row.issued_at),
        date(row.expires_at),
        "issued",
      ),
      replayed: row.outcome === "replayed",
    });
  }

  async listForSelectedHousehold(input: { applicationUserId: Uuid }) {
    const rows = await this.database.execute<
      Row & { claimant_subject: string | null }
    >(sql`
      select invitation_id::text as invitation_id,
             household_id::text as household_id,
             issuer_user_id::text as issuer_user_id,
             claimant_user_id::text as claimant_user_id,
             claimant_subject, state, issued_at, expires_at, claimed_at,
             decided_at, decided_by_user_id::text as decided_by_user_id
        from public.list_household_invitations(
          ${input.applicationUserId.toString()}::uuid, now()
        )
    `);
    const invitations = rows.rows.map((row) => invitation(row));
    const requesters = new Map<string, string>();
    for (const row of rows.rows) {
      if (row.claimant_subject)
        requesters.set(row.invitation_id, row.claimant_subject);
    }
    return result({ invitations, requesters });
  }

  async revoke(input: {
    applicationUserId: Uuid;
    invitationId: Uuid;
    now: Date;
  }) {
    const rows = await this.database.execute<{ outcome: string }>(sql`
      select public.revoke_household_invitation(
        ${input.applicationUserId.toString()}::uuid,
        ${input.invitationId.toString()}::uuid,
        ${input.now}
      ) as outcome
    `);
    const status = rows.rows[0]?.outcome;
    if (status === "revoked") return result({ status: "revoked" as const });
    return {
      ok: false as const,
      error: mapAdmissionError(status ?? "unavailable"),
    };
  }

  async claim(input: {
    applicationUserId: Uuid;
    secretDigest: string;
    now: Date;
  }) {
    const rows = await this.database.execute<Row & { outcome: string }>(sql`
      select outcome, invitation_id::text as invitation_id,
             household_id::text as household_id, issuer_user_id::text as issuer_user_id,
             claimant_user_id::text as claimant_user_id, state, issued_at, expires_at,
             claimed_at, decided_at, decided_by_user_id::text as decided_by_user_id
        from public.claim_household_invitation(
          ${input.applicationUserId.toString()}::uuid,
          ${input.secretDigest}, ${input.now}
        )
    `);
    const row = rows.rows[0];
    if (row?.outcome === "claimed") return result(invitation(row));
    if (row?.outcome === "rate-limited")
      return { ok: false as const, error: "rate-limited" as const };
    if (row?.outcome === "not-eligible")
      return { ok: false as const, error: "not-eligible" as const };
    if (row?.outcome === "selection-conflict")
      return { ok: false as const, error: "selection-conflict" as const };
    return { ok: false as const, error: "unavailable" as const };
  }

  async listMyAdmissionRequests(input: { applicationUserId: Uuid; now: Date }) {
    const rows = await this.database.execute<
      Row & { request_expires_at: Date | string | null }
    >(sql`
      select invitation_id::text as invitation_id,
             null::text as household_id, null::text as issuer_user_id,
             null::text as claimant_user_id, state, issued_at, expires_at,
             claimed_at, null::timestamptz as decided_at,
             null::uuid as decided_by_user_id, request_expires_at
        from public.get_my_admission_requests(
          ${input.applicationUserId.toString()}::uuid, ${input.now}
        )
    `);
    return rows.rows.map((row) => ({
      id: new Uuid(row.invitation_id),
      state:
        row.state as import("@home-os/core/household").HouseholdInvitationViewState,
      issuedAt: date(row.issued_at),
      expiresAt: date(row.expires_at),
      claimedAt: row.claimed_at ? date(row.claimed_at) : null,
      requestExpiresAt: row.request_expires_at
        ? date(row.request_expires_at)
        : null,
    }));
  }

  async withdraw(input: {
    applicationUserId: Uuid;
    invitationId: Uuid;
    now: Date;
  }) {
    const rows = await this.database.execute<{ outcome: string }>(sql`
      select public.withdraw_admission_request(
        ${input.applicationUserId.toString()}::uuid,
        ${input.invitationId.toString()}::uuid,
        ${input.now}
      ) as outcome
    `);
    const value = rows.rows[0]?.outcome;
    if (value === "withdrawn") return result({ status: "withdrawn" as const });
    return {
      ok: false as const,
      error: mapAdmissionError(value ?? "unavailable"),
    };
  }

  async decide(input: {
    applicationUserId: Uuid;
    invitationId: Uuid;
    decision: "approved" | "rejected";
    now: Date;
  }) {
    const rows = await this.database.execute<{ outcome: string }>(sql`
      select public.decide_household_admission(
        ${input.applicationUserId.toString()}::uuid,
        ${input.invitationId.toString()}::uuid,
        ${input.decision}, ${input.now}
      ) as outcome
    `);
    const value = rows.rows[0]?.outcome;
    if (value === input.decision) return result({ status: value });
    return {
      ok: false as const,
      error: mapAdmissionError(value ?? "unavailable"),
    };
  }
}
