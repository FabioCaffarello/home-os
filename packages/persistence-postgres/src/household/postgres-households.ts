import type {
  HouseholdContextRepository,
  HouseholdRepository,
} from "@home-os/core/household";
import {
  HOUSEHOLD_DIRECTORY_PAGE_SIZE,
  Household,
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  HouseholdName,
  isHouseholdRole,
} from "@home-os/core/household";
import { ApplicationUserId, IdentitySubject } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import type { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";

function persistedRole(value: unknown) {
  if (!isHouseholdRole(value))
    throw new PersistedStateError("HouseholdMembership");
  return value;
}

/** PostgreSQL adapter for membership-scoped Household reads and rename. */
export class PostgresHouseholdRepository
  implements HouseholdRepository, HouseholdContextRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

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
          new HouseholdMembershipId(row.membership_id),
          household.id,
          new ApplicationUserId(applicationUserId.toString()),
          persistedRole(row.role),
          row.role_version,
          true,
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
        const householdId = new HouseholdId(row.household_id as string);
        return {
          household: new Household(
            new HouseholdId(householdId.toString()),
            name.value,
          ),
          membership: new HouseholdMembership(
            new HouseholdMembershipId(row.membership_id as string),
            householdId,
            new ApplicationUserId(applicationUserId.toString()),
            persistedRole(row.role),
            row.role_version as number,
            row.is_selected === true,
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
      member_is_selected: boolean | null;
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
               membership.is_selected as member_is_selected,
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
             directory_page.member_is_selected,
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
    const householdId = new HouseholdId(row.household_id);
    const access = {
      household: new Household(
        new HouseholdId(householdId.toString()),
        householdName.value,
      ),
      membership: new HouseholdMembership(
        new HouseholdMembershipId(row.viewer_membership_id as string),
        householdId,
        new ApplicationUserId(input.applicationUserId.toString()),
        persistedRole(row.viewer_role),
        row.viewer_role_version as number,
        true,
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
              new HouseholdMembershipId(member.member_membership_id as string),
              householdId,
              new ApplicationUserId(member.member_user_id as string),
              persistedRole(member.member_role),
              member.member_role_version as number,
              member.member_is_selected as boolean,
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
