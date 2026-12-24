import { HouseholdInvitationId } from "@home-os/core/household";
import type { PostgresQueryExecutor } from "@home-os/database";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { PersistedStateError } from "../persistence-error";
import { PostgresHouseholdInvitationRepository } from "./postgres-household-invitations";

const id = "123e4567-e89b-42d3-a456-426614174000";
const row = {
  invitation_id: id,
  state: "claimed",
  issued_at: "2026-12-24T12:00:00.000Z",
  expires_at: "2026-12-26T12:00:00.000Z",
  claimed_at: "2026-12-24T12:00:00.000Z",
  request_expires_at: "2026-12-31T12:00:00.000Z",
};

function repository(value: Record<string, unknown>) {
  const database = {
    execute: async () => ({ rows: [value] }),
  } as unknown as PostgresQueryExecutor;
  return new PostgresHouseholdInvitationRepository(database);
}

describe("Postgres admission request projections", () => {
  it("validates state, nominal identity, and persisted timestamps", async () => {
    const result = await repository(row).listMyAdmissionRequests({
      applicationUserId: new Uuid("123e4567-e89b-42d3-a456-426614174001"),
      now: new Date("2026-12-24T12:00:00.000Z"),
    });
    expect(result[0]?.id).toBeInstanceOf(HouseholdInvitationId);

    for (const corrupt of [
      { ...row, state: "invented" },
      { ...row, invitation_id: "not-a-uuid" },
      { ...row, expires_at: "not-a-date" },
    ])
      await expect(
        repository(corrupt).listMyAdmissionRequests({
          applicationUserId: new Uuid("123e4567-e89b-42d3-a456-426614174001"),
          now: new Date("2026-12-24T12:00:00.000Z"),
        }),
      ).rejects.toBeInstanceOf(PersistedStateError);
  });
});
