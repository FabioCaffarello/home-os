import type {
  HouseholdContextRepository,
  HouseholdRepository,
} from "@home-os/core/household";
import {
  HOUSEHOLD_DIRECTORY_PAGE_SIZE,
  Household,
  HouseholdId,
  HouseholdMembership,
  HouseholdName,
} from "@home-os/core/household";
import { IdentitySubject } from "@home-os/core/identity";
import type { openDatabase } from "@home-os/database";
import { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";

type Database = ReturnType<typeof openDatabase>["db"];

class OnboardingAlreadyStarted extends Error {}
class CreationRequestConflict extends Error {}
class AccountInactive extends Error {}

/** PostgreSQL adapter for membership-scoped Household reads and creation. */
export class PostgresHouseholdRepository
  implements HouseholdRepository, HouseholdContextRepository
{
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
          return new Household(new HouseholdId(claim.household_id), name.value);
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
      role_version: number;
      membership_id: string;
      has_membership: boolean;
      onboarding_complete: boolean;
    }>(sql`
      select h.id::text as id, h.name, m.role, m.role_version,
             m.id::text as membership_id,
             exists (
               select 1 from household_membership all_memberships
               where all_memberships.application_user_id = u.id
                 and all_memberships.ended_at is null
             ) as has_membership,
             exists (
               select 1 from household_onboarding onboarding
               where onboarding.application_user_id = u.id
             ) as onboarding_complete
      from application_user u
      left join household_membership m
        on m.application_user_id = u.id and m.is_selected
       and m.ended_at is null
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
    const household = new Household(new HouseholdId(row.id), name.value);
    return {
      status: "selected" as const,
      access: {
        household,
        membership: new HouseholdMembership(
          new Uuid(row.membership_id),
          household.id,
          applicationUserId,
          row.role,
          row.role_version,
        ),
      },
    };
  }

  async listMyHouseholds(applicationUserId: Uuid) {
    const result = await this.database.execute<{
      active: boolean;
      has_membership: boolean;
      onboarding_complete: boolean;
      selected_count: string;
      household_id: string | null;
      household_name: string | null;
      role: "administrator" | "member" | null;
      role_version: number | null;
      membership_id: string | null;
      is_selected: boolean | null;
    }>(sql`
      select account.active,
             exists (
               select 1 from public.household_membership any_membership
                where any_membership.application_user_id = account.id
                  and any_membership.ended_at is null
             ) as has_membership,
             exists (
               select 1 from public.household_onboarding onboarding
                where onboarding.application_user_id = account.id
             ) as onboarding_complete,
             count(membership.household_id) filter (where membership.is_selected)
               over ()::text as selected_count,
             household.id::text as household_id,
             household.name as household_name,
             membership.role,
             membership.role_version,
             membership.id::text as membership_id,
             membership.is_selected
        from public.application_user account
        left join public.household_membership membership
          on membership.application_user_id = account.id
         and membership.ended_at is null
        left join public.household household
          on household.id = membership.household_id
       where account.id = ${applicationUserId.toString()}::uuid
       order by membership.created_at, membership.household_id
    `);
    const first = result.rows[0];
    if (!first?.active) return { status: "account-inactive" as const };
    const memberships = result.rows.filter(
      (row) => row.household_id !== null && row.household_name !== null,
    );
    if (memberships.length === 0) {
      return !first.has_membership && !first.onboarding_complete
        ? { status: "onboarding" as const }
        : { status: "selection-unavailable" as const };
    }
    if (Number(first.selected_count) > 1)
      return { status: "selection-unavailable" as const };
    return {
      status: "available" as const,
      households: memberships.map((row) => {
        const name = HouseholdName.parse(row.household_name as string);
        if (!name.ok) throw new Error("Stored household name is invalid");
        const householdId = new Uuid(row.household_id as string);
        return {
          household: new Household(
            new HouseholdId(householdId.toString()),
            name.value,
          ),
          membership: new HouseholdMembership(
            new Uuid(row.membership_id as string),
            householdId,
            applicationUserId,
            row.role as "administrator" | "member",
            row.role_version as number,
          ),
          selected: row.is_selected === true,
        };
      }),
    };
  }

  async selectMyHousehold(input: {
    applicationUserId: Uuid;
    householdId: Uuid;
  }) {
    const rows = await this.database.execute<{
      outcome: string;
      household_id: string | null;
    }>(sql`
      select outcome, household_id::text as household_id
        from public.select_my_household(
          ${input.applicationUserId.toString()}::uuid,
          ${input.householdId.toString()}::uuid
        )
    `);
    const row = rows.rows[0];
    if (!row) throw new Error("Household selection returned no outcome");
    if (row.outcome === "account-inactive")
      return { ok: false as const, error: "account-inactive" as const };
    if (row.outcome === "not-member")
      return { ok: false as const, error: "not-member" as const };
    if (row.outcome === "conflict")
      return { ok: false as const, error: "conflict" as const };
    if (
      (row.outcome !== "selected" && row.outcome !== "unchanged") ||
      row.household_id !== input.householdId.toString()
    )
      throw new Error("Household selection returned an invalid outcome");
    return {
      ok: true as const,
      value: {
        householdId: input.householdId,
        changed: row.outcome === "selected",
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
        household: new Household(
          new HouseholdId(input.household.id.toString()),
          name.value,
        ),
        changed: row.outcome === "updated",
      },
    };
  }

  async listMyHouseholdMembers(input: {
    applicationUserId: Uuid;
    page: number;
  }) {
    const offset = (input.page - 1) * HOUSEHOLD_DIRECTORY_PAGE_SIZE;
    const result = await this.database.execute<{
      active: boolean;
      has_membership: boolean;
      onboarding_complete: boolean;
      household_id: string | null;
      household_name: string | null;
      viewer_role: "administrator" | "member" | null;
      viewer_role_version: number | null;
      viewer_membership_id: string | null;
      member_user_id: string | null;
      member_role: "administrator" | "member" | null;
      member_role_version: number | null;
      member_membership_id: string | null;
      identity_subject: string | null;
      member_active: boolean | null;
    }>(sql`
      with viewer as materialized (
        select account.active,
               exists (
                 select 1
                   from public.household_membership any_membership
                  where any_membership.application_user_id = account.id
                    and any_membership.ended_at is null
               ) as has_membership,
               exists (
                 select 1
                   from public.household_onboarding onboarding
                  where onboarding.application_user_id = account.id
               ) as onboarding_complete,
               selected.household_id,
               selected.role as viewer_role,
               selected.role_version as viewer_role_version,
               selected.id::text as viewer_membership_id,
               household.name as household_name
          from public.application_user account
          left join lateral (
            select membership.id, membership.household_id, membership.role,
                   membership.role_version
              from public.household_membership membership
             where membership.application_user_id = account.id
               and membership.is_selected
               and membership.ended_at is null
             limit 1
          ) selected on true
          left join public.household household
            on household.id = selected.household_id
         where account.id = ${input.applicationUserId.toString()}::uuid
      ), directory_page as (
        select membership.application_user_id,
               membership.role,
               membership.role_version,
               membership.id as membership_id,
               account.identity_subject,
               account.active as member_active
          from viewer
          join public.household_membership membership
            on membership.household_id = viewer.household_id
           and membership.ended_at is null
          join public.application_user account
            on account.id = membership.application_user_id
         where account.active or viewer.viewer_role = 'administrator'
         order by account.active desc, membership.application_user_id
         limit ${HOUSEHOLD_DIRECTORY_PAGE_SIZE + 1}
        offset ${offset}
      )
      select viewer.active,
             viewer.has_membership,
             viewer.onboarding_complete,
             viewer.household_id::text as household_id,
             viewer.household_name,
             viewer.viewer_role,
             viewer.viewer_role_version,
             viewer.viewer_membership_id,
             directory_page.application_user_id::text as member_user_id,
             directory_page.role as member_role,
             directory_page.role_version as member_role_version,
             directory_page.membership_id::text as member_membership_id,
             directory_page.identity_subject,
             directory_page.member_active
        from viewer
        left join directory_page on true
    `);
    const row = result.rows[0];
    if (!row?.active) return { status: "account-inactive" as const };
    if (!row.household_id) {
      if (!row.has_membership && !row.onboarding_complete)
        return { status: "onboarding" as const };
      return { status: "selection-unavailable" as const };
    }
    if (!row.household_name || !row.viewer_role)
      return { status: "selection-unavailable" as const };

    const householdName = HouseholdName.parse(row.household_name);
    if (!householdName.ok) throw new Error("Stored household name is invalid");
    const householdId = new Uuid(row.household_id);
    const access = {
      household: new Household(
        new HouseholdId(householdId.toString()),
        householdName.value,
      ),
      membership: new HouseholdMembership(
        new Uuid(row.viewer_membership_id as string),
        householdId,
        input.applicationUserId,
        row.viewer_role,
        row.viewer_role_version as number,
      ),
    };

    const directoryRows = result.rows.filter(
      (member) =>
        member.member_user_id !== null &&
        member.member_role !== null &&
        member.member_active !== null &&
        member.identity_subject !== null,
    );
    if (input.page === 1 && directoryRows.length === 0)
      return { status: "selection-unavailable" as const };

    return {
      status: "selected" as const,
      access,
      members: directoryRows
        .slice(0, HOUSEHOLD_DIRECTORY_PAGE_SIZE)
        .map((member) => {
          const identitySubject = IdentitySubject.parse(
            member.identity_subject as string,
          );
          if (!identitySubject.ok)
            throw new Error("Stored application identity is invalid");
          return {
            membership: new HouseholdMembership(
              new Uuid(member.member_membership_id as string),
              householdId,
              new Uuid(member.member_user_id as string),
              member.member_role as "administrator" | "member",
              member.member_role_version as number,
            ),
            identitySubject: identitySubject.value,
            active: member.member_active as boolean,
          };
        }),
      page: input.page,
      hasMore: directoryRows.length > HOUSEHOLD_DIRECTORY_PAGE_SIZE,
    };
  }
}
