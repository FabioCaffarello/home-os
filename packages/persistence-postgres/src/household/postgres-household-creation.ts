import type {
  HouseholdCreationRepository,
  HouseholdCreationState,
} from "@home-os/core/household";
import { Household, HouseholdId, HouseholdName } from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresTransaction } from "@home-os/database";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";

/** Transaction-scoped state loader and narrow inserts for accepted onboarding. */
export class PostgresHouseholdCreationRepository
  implements HouseholdCreationRepository
{
  constructor(private readonly transaction: PostgresTransaction) {}

  async lockAndLoadCreationState(
    applicationUserId: ApplicationUserId,
  ): Promise<HouseholdCreationState> {
    await this.transaction.execute(sql`
      select pg_advisory_xact_lock(
        hashtextextended(${applicationUserId.toString()}, 4815162342)
      )
    `);
    const activeAccount = await this.transaction.execute<{ active: boolean }>(
      sql`
        select lock_active_application_user(
          ${applicationUserId.toString()}::uuid
        ) as active
      `,
    );
    if (!activeAccount.rows[0]?.active)
      return {
        accountActive: false,
        hasMembership: false,
        onboardingClaim: null,
      };

    const result = await this.transaction.execute<{
      has_membership: boolean;
      household_id: string | null;
      original_name: string | null;
      request_key: string | null;
      has_historical_membership: boolean;
    }>(sql`
      select exists (
               select 1 from household_membership membership
                where membership.application_user_id = ${applicationUserId.toString()}::uuid
             ) as has_membership,
             onboarding.household_id::text as household_id,
             onboarding.household_name as original_name,
             onboarding.request_key,
             exists (
               select 1 from household_membership membership
                where membership.household_id = onboarding.household_id
                  and membership.application_user_id = ${applicationUserId.toString()}::uuid
             ) as has_historical_membership
        from (select 1) seed
        left join household_onboarding onboarding
          on onboarding.application_user_id = ${applicationUserId.toString()}::uuid
    `);
    const row = result.rows[0];
    if (!row) throw new Error("Household creation state was not returned");
    const hasClaim =
      row.household_id !== null ||
      row.original_name !== null ||
      row.request_key !== null;
    let onboardingClaim: HouseholdCreationState["onboardingClaim"] = null;
    if (hasClaim) {
      const householdId = row.household_id;
      const originalName = row.original_name;
      const requestKey = row.request_key;
      if (!householdId || !originalName || !requestKey)
        throw new PersistedStateError("HouseholdOnboarding");
      try {
        const name = HouseholdName.parse(originalName);
        if (!name.ok || name.value.value !== originalName)
          throw new Error("Invalid stored household name");
        onboardingClaim = {
          household: new Household(new HouseholdId(householdId), name.value),
          requestKey,
          hasHistoricalMembership: row.has_historical_membership,
        };
      } catch (cause) {
        throw new PersistedStateError("HouseholdOnboarding", { cause });
      }
    }
    return {
      accountActive: true,
      hasMembership: row.has_membership,
      onboardingClaim,
    };
  }

  async insertAcceptedCreation(
    input: Parameters<HouseholdCreationRepository["insertAcceptedCreation"]>[0],
  ) {
    await this.transaction.execute(sql`
      insert into household (id, name)
      values (${input.household.id.toString()}::uuid, ${input.household.name.value})
    `);
    await this.transaction.execute(sql`
      insert into household_membership (
        id, household_id, application_user_id, role, role_version,
        creation_request_key, is_selected, created_at
      ) values (
        ${input.initialMembership.id.toString()}::uuid,
        ${input.initialMembership.householdId.toString()}::uuid,
        ${input.initialMembership.applicationUserId.toString()}::uuid,
        ${input.initialMembership.role},
        ${input.initialMembership.roleVersion},
        ${input.requestKey},
        ${input.initialMembership.selected},
        ${input.initialMembership.createdAt.toISOString()}::timestamptz
      )
    `);
    await this.transaction.execute(sql`
      insert into household_onboarding (
        application_user_id, household_id, request_key, household_name
      ) values (
        ${input.initialMembership.applicationUserId.toString()}::uuid,
        ${input.household.id.toString()}::uuid,
        ${input.requestKey},
        ${input.household.name.value}
      )
    `);
  }
}
