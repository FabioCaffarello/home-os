import type { HouseholdRepository } from "@home-os/core";
import { Household, HouseholdMembership, HouseholdName } from "@home-os/core";
import type { openDatabase } from "@home-os/database";
import { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";

type Database = ReturnType<typeof openDatabase>["db"];

class OnboardingAlreadyStarted extends Error {}
class CreationRequestConflict extends Error {}
class AccountInactive extends Error {}

/** PostgreSQL adapter for membership-scoped Household reads and creation. */
export class PostgresHouseholdRepository implements HouseholdRepository {
  constructor(private readonly database: Database) {}

  async createWithInitialAdministrator(input: {
    household: Household;
    applicationUserId: Uuid;
    requestKey: string;
  }) {
    try {
      const household = await this.database.transaction(async (transaction) => {
        await transaction.execute(sql`
          select pg_advisory_xact_lock(
            hashtextextended(${input.applicationUserId.toString()}, 4815162342)
          )
        `);
        const activeAccount = await transaction.execute<{
          active: boolean;
        }>(sql`
          select lock_active_application_user(
            ${input.applicationUserId.toString()}::uuid
          ) as active
        `);
        if (!activeAccount.rows[0]?.active) throw new AccountInactive();

        const onboarding = await transaction.execute<{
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
          const membership = await transaction.execute(sql`
            select 1 from household_membership
            where household_id = ${claim.household_id}::uuid
              and application_user_id = ${input.applicationUserId.toString()}::uuid
          `);
          if (!membership.rows[0]) throw new OnboardingAlreadyStarted();
          const name = HouseholdName.parse(claim.household_name);
          if (!name.ok) throw new Error("Stored household name is invalid");
          return new Household(new Uuid(claim.household_id), name.value);
        }

        const existing = await transaction.execute<{
          household_id: string;
        }>(sql`
          select household_id::text as household_id
          from household_membership m
          where m.application_user_id = ${input.applicationUserId.toString()}::uuid
          limit 1
        `);
        if (existing.rows[0]) throw new OnboardingAlreadyStarted();

        await transaction.execute(sql`
          insert into household (id, name)
          values (${input.household.id.toString()}::uuid, ${input.household.name.value})
        `);
        await transaction.execute(sql`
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
        await transaction.execute(sql`
          insert into household_onboarding (
            application_user_id, household_id, request_key, household_name
          ) values (
            ${input.applicationUserId.toString()}::uuid,
            ${input.household.id.toString()}::uuid,
            ${input.requestKey},
            ${input.household.name.value}
          )
        `);
        return input.household;
      });
      return { ok: true as const, value: household };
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

  async resolveSelectionForMemberId(applicationUserId: Uuid) {
    const result = await this.database.execute<{
      id: string;
      name: string;
      role: "administrator" | "member";
      has_membership: boolean;
      onboarding_complete: boolean;
    }>(sql`
      select h.id::text as id, h.name, m.role,
             exists (
               select 1 from household_membership all_memberships
               where all_memberships.application_user_id = u.id
             ) as has_membership,
             exists (
               select 1 from household_onboarding onboarding
               where onboarding.application_user_id = u.id
             ) as onboarding_complete
      from application_user u
      left join household_membership m
        on m.application_user_id = u.id and m.is_selected
      left join household h on h.id = m.household_id
      where u.id = ${applicationUserId.toString()}::uuid and u.active
    `);
    const row = result.rows[0];
    if (!row) return { status: "selection-unavailable" as const };
    if (!row.has_membership && !row.onboarding_complete)
      return { status: "onboarding" as const };
    if (!row.has_membership || !row.id || !row.name || !row.role)
      return { status: "selection-unavailable" as const };
    const name = HouseholdName.parse(row.name);
    if (!name.ok) throw new Error("Stored household name is invalid");
    const household = new Household(new Uuid(row.id), name.value);
    return {
      status: "selected" as const,
      access: {
        household,
        membership: new HouseholdMembership(
          household.id,
          applicationUserId,
          row.role,
        ),
      },
    };
  }

  async renameSelectedForAdministrator(input: {
    applicationUserId: Uuid;
    household: Household;
    expectedName: string;
  }) {
    const result = await this.database.execute<{
      outcome: string;
      current_name: string | null;
    }>(sql`
      select outcome, current_name
      from public.rename_selected_household(
        ${input.applicationUserId.toString()}::uuid,
        ${input.household.id.toString()}::uuid,
        ${input.expectedName},
        ${input.household.name.value}
      )
    `);
    const row = result.rows[0];
    if (!row) throw new Error("Household rename returned no outcome");
    if (row.outcome === "account-inactive")
      return { ok: false as const, error: "account-inactive" as const };
    if (row.outcome === "not-authorized")
      return { ok: false as const, error: "not-authorized" as const };
    if (row.outcome === "not-selected")
      return { ok: false as const, error: "not-selected" as const };
    if (row.outcome === "conflict")
      return { ok: false as const, error: "conflict" as const };
    if (
      (row.outcome !== "updated" && row.outcome !== "unchanged") ||
      row.current_name === null
    )
      throw new Error("Household rename returned an invalid outcome");
    const name = HouseholdName.parse(row.current_name);
    if (!name.ok) throw new Error("Stored household name is invalid");
    return {
      ok: true as const,
      value: {
        household: new Household(input.household.id, name.value),
        changed: row.outcome === "updated",
      },
    };
  }
}
