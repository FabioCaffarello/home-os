import type {
  HouseholdInvitationRepository,
  HouseholdInvitationSummary,
} from "@home-os/core/household";
import {
  ADMISSION_REQUEST_LIFETIME_MS,
  HouseholdInvitationId,
} from "@home-os/core/household";
import type { PostgresQueryExecutor } from "@home-os/database";
import type { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";

type Row = {
  invitation_id: string;
  state: string;
  issued_at: Date | string;
  expires_at: Date | string;
  claimed_at: Date | string | null;
};

function date(value: Date | string): Date {
  const parsed = value instanceof Date ? new Date(value) : new Date(value);
  if (!Number.isFinite(parsed.getTime()))
    throw new RangeError("Invalid persisted invitation timestamp");
  return parsed;
}

/** Read adapter for invitation views; all mutations use the Core command port. */
export class PostgresHouseholdInvitationRepository
  implements HouseholdInvitationRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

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
    const invitations = rows.rows.map((row): HouseholdInvitationSummary => {
      try {
        if (
          ![
            "issued",
            "claimed",
            "approved",
            "rejected",
            "revoked",
            "withdrawn",
            "expired",
          ].includes(row.state)
        )
          throw new RangeError("Invalid persisted invitation summary state");
        const claimedAt = row.claimed_at ? date(row.claimed_at) : null;
        return {
          id: new HouseholdInvitationId(row.invitation_id),
          state:
            row.state as import("@home-os/core/household").HouseholdInvitationViewState,
          issuedAt: date(row.issued_at),
          expiresAt: date(row.expires_at),
          claimedAt,
          requestExpiresAt: claimedAt
            ? new Date(claimedAt.getTime() + ADMISSION_REQUEST_LIFETIME_MS)
            : null,
        };
      } catch (cause) {
        throw new PersistedStateError("HouseholdInvitationSummary", { cause });
      }
    });
    const requesters = new Map<string, string>();
    for (const row of rows.rows) {
      if (row.claimant_subject)
        requesters.set(row.invitation_id, row.claimant_subject);
    }
    return { ok: true as const, value: { invitations, requesters } };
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
    return rows.rows.map((row) => {
      try {
        if (
          ![
            "issued",
            "claimed",
            "approved",
            "rejected",
            "revoked",
            "withdrawn",
            "expired",
          ].includes(row.state)
        )
          throw new RangeError("Invalid persisted admission status");
        return {
          id: new HouseholdInvitationId(row.invitation_id),
          state:
            row.state as import("@home-os/core/household").HouseholdInvitationViewState,
          issuedAt: date(row.issued_at),
          expiresAt: date(row.expires_at),
          claimedAt: row.claimed_at ? date(row.claimed_at) : null,
          requestExpiresAt: row.request_expires_at
            ? date(row.request_expires_at)
            : null,
        };
      } catch (cause) {
        throw new PersistedStateError("AdmissionRequestStatus", { cause });
      }
    });
  }
}
