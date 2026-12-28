import { HouseholdId } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import { expect, it } from "vitest";
import { PostgresHouseholdAgreementCommandRepository } from "../src/agreements/postgres-household-agreements";
import { PostgresHouseholdAdmissionCommandRepository } from "../src/household/postgres-household-admission-commands";
import { PersistedStateError } from "../src/persistence-error";

const actorId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
const householdId = new HouseholdId("123e4567-e89b-42d3-a456-426614174001");
const membershipId = "123e4567-e89b-42d3-a456-426614174002";
const createdAt = "2026-12-24T12:00:00.000Z";

function executor(facts: Record<string, unknown>) {
  return {
    execute: async () => ({ rows: [{ facts }] }),
  } as unknown as PostgresQueryExecutor;
}

it("rejects corrupt claim counters before applying rate limits", async () => {
  function claim(recentFailedClaims: unknown) {
    const database = executor({
      actorActive: true,
      invitation: null,
      applicantMemberships: [],
      recentFailedClaims,
    });
    return new PostgresHouseholdAdmissionCommandRepository(
      database,
    ).lockForClaim({
      actorUserId: actorId,
      secretDigest: "a".repeat(64),
      now: new Date(createdAt),
    });
  }
  await expect(claim(0)).resolves.toMatchObject({ recentFailedClaims: 0 });
  for (const value of [null, false, "0", -1, 1.5, 2 ** 53])
    await expect(claim(value)).rejects.toThrow(PersistedStateError);
});

it("rejects coerced role versions in agreement membership facts", async () => {
  function proposal(roleVersion: unknown) {
    const membership = {
      id: membershipId,
      applicationUserId: actorId.toString(),
      householdId: householdId.toString(),
      role: "member",
      roleVersion,
      selected: true,
      createdAt,
      endedAt: null,
      endedByUserId: null,
      endReason: null,
    };
    const database = executor({
      actorActive: true,
      agreementExists: false,
      agreement: null,
      memberships: [{ membershipId, membership, accountActive: true }],
    });
    return new PostgresHouseholdAgreementCommandRepository(
      database,
    ).lockForProposal({
      actorId,
      householdId,
      participantIds: [],
    });
  }
  await expect(proposal(1)).resolves.toMatchObject({ actorActive: true });
  for (const value of [true, "1", [1]])
    await expect(proposal(value)).rejects.toThrow(PersistedStateError);
});
