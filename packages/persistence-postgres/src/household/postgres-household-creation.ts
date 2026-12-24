import type { HouseholdCreationRepository } from "@home-os/core/household";
import { Household, HouseholdId, HouseholdName } from "@home-os/core/household";
import type { PostgresTransaction } from "@home-os/database";
import type { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";

class OnboardingAlreadyStarted extends Error {}
class CreationRequestConflict extends Error {}
class AccountInactive extends Error {}

/** Transaction-scoped adapter for the existing atomic onboarding writes. */
export class PostgresHouseholdCreationRepository
  implements HouseholdCreationRepository
{
  constructor(private readonly transaction: PostgresTransaction) {}

  async createWithInitialAdministrator(input: {
    household: Household;
    applicationUserId: Uuid;
    requestKey: string;
  }) {
    try {
      await this.transaction.execute(sql`
        select pg_advisory_xact_lock(
          hashtextextended(${input.applicationUserId.toString()}, 4815162342)
        )
      `);
      const activeAccount = await this.transaction.execute<{ active: boolean }>(
        sql`
          select lock_active_application_user(
            ${input.applicationUserId.toString()}::uuid
          ) as active
        `,
      );
      if (!activeAccount.rows[0]?.active) throw new AccountInactive();

      const onboarding = await this.transaction.execute<{
        household_id: string;
        household_name: string;
        request_key: string;
      }>(sql`
        select household_id::text as household_id, household_name, request_key
        from household_onboarding
        where application_user_id = ${input.applicationUserId.toString()}::uuid
      `);
      const claim = onboarding.rows[0];
      if (claim) {
        if (claim.request_key !== input.requestKey)
          throw new OnboardingAlreadyStarted();
        if (claim.household_name !== input.household.name.value)
          throw new CreationRequestConflict();
        const membership = await this.transaction.execute(sql`
          select 1 from household_membership
          where household_id = ${claim.household_id}::uuid
            and application_user_id = ${input.applicationUserId.toString()}::uuid
        `);
        if (!membership.rows[0]) throw new OnboardingAlreadyStarted();
        const name = HouseholdName.parse(claim.household_name);
        if (!name.ok) throw new Error("Stored household name is invalid");
        return {
          ok: true as const,
          value: new Household(new HouseholdId(claim.household_id), name.value),
        };
      }

      const existing = await this.transaction.execute<{ household_id: string }>(
        sql`
          select household_id::text as household_id
          from household_membership m
          where m.application_user_id = ${input.applicationUserId.toString()}::uuid
          limit 1
        `,
      );
      if (existing.rows[0]) throw new OnboardingAlreadyStarted();

      await this.transaction.execute(sql`
        insert into household (id, name)
        values (${input.household.id.toString()}::uuid, ${input.household.name.value})
      `);
      await this.transaction.execute(sql`
        insert into household_membership (
          household_id, application_user_id, role, creation_request_key,
          is_selected
        ) values (
          ${input.household.id.toString()}::uuid,
          ${input.applicationUserId.toString()}::uuid,
          'administrator',
          ${input.requestKey},
          true
        )
      `);
      await this.transaction.execute(sql`
        insert into household_onboarding (
          application_user_id, household_id, request_key, household_name
        ) values (
          ${input.applicationUserId.toString()}::uuid,
          ${input.household.id.toString()}::uuid,
          ${input.requestKey},
          ${input.household.name.value}
        )
      `);
      return { ok: true as const, value: input.household };
    } catch (error) {
      if (error instanceof OnboardingAlreadyStarted)
        return { ok: false as const, error: "onboarding-complete" as const };
      if (error instanceof CreationRequestConflict)
        return { ok: false as const, error: "idempotency-conflict" as const };
      if (error instanceof AccountInactive)
        return { ok: false as const, error: "account-inactive" as const };
      throw error;
    }
  }
}
