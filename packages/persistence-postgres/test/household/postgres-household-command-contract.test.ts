import type { Household, HouseholdMembership } from "@home-os/core/household";
import type { PostgresQueryExecutor } from "@home-os/database";
import { defineHouseholdCommandMembershipFactsContract } from "../../../core/test/support/household/household-command-repository.contract";
import { PostgresHouseholdCommandRepository } from "../../src/household/postgres-household-commands";

function sequentialDatabase(rows: unknown[]): PostgresQueryExecutor {
  let index = 0;
  return {
    execute: async () => ({ rows: [rows[index++]] }),
  } as unknown as PostgresQueryExecutor;
}

defineHouseholdCommandMembershipFactsContract(
  "PostgreSQL mapper adapter",
  async () => {
    let household: Household | undefined;
    let membership: HouseholdMembership | undefined;
    return {
      async seed(input) {
        household = input.household;
        membership = input.membership;
      },
      async load(input) {
        if (!household || !membership)
          throw new Error("PostgreSQL contract fixture was not seeded");
        const repository = new PostgresHouseholdCommandRepository(
          sequentialDatabase([
            { locked: true },
            { active: true },
            { id: household.id.toString(), name: household.name.value },
            {
              id: membership.id.toString(),
              household_id: membership.householdId.toString(),
              application_user_id: membership.applicationUserId.toString(),
              role: membership.role,
              role_version: membership.roleVersion,
              is_selected: membership.selected,
              created_at: membership.createdAt.toISOString(),
              ended_at: membership.endedAt?.toISOString() ?? null,
              ended_by_user_id: membership.endedByUserId?.toString() ?? null,
              end_reason: membership.endReason,
              account_active: true,
            },
          ]),
        );
        return repository.lockMembershipState(input);
      },
      async close() {},
    };
  },
);
