import type {
  HouseholdCommandMembership,
  HouseholdCommandRepository,
  HouseholdId,
  HouseholdMembershipCommandState,
  HouseholdMembershipId,
  HouseholdProfileCommandState,
  HouseholdSelectionCommandState,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import type { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";
import { PersistedStateError } from "../persistence-error";
import { persistedHousehold, persistedMembership } from "./postgres-households";

type MembershipRow = {
  id: string;
  household_id: string;
  application_user_id: string;
  role: unknown;
  role_version: unknown;
  is_selected: unknown;
  created_at: string | null;
  ended_at: string | null;
  ended_by_user_id: string | null;
  end_reason: unknown;
  account_active: boolean;
};

function mapMembership(row: MembershipRow): HouseholdCommandMembership {
  return {
    membership: persistedMembership({
      id: row.id,
      householdId: row.household_id,
      applicationUserId: row.application_user_id,
      role: row.role,
      roleVersion: row.role_version,
      selected: row.is_selected,
      createdAt: row.created_at,
      endedAt: row.ended_at,
      endedByUserId: row.ended_by_user_id,
      endReason: row.end_reason,
    }),
    accountActive: row.account_active,
  };
}

async function lock(
  database: PostgresQueryExecutor,
  actorUserId: Uuid,
  householdId: Uuid | null,
  targetUserId: Uuid | null,
  targetMembershipId: Uuid | null,
  scope: "selection" | "profile" | "membership",
): Promise<boolean> {
  const rows = await database.execute<{ locked: boolean }>(sql`
    select public.lock_household_command_state(
      ${actorUserId.toString()}::uuid,
      ${householdId?.toString() ?? null}::uuid,
      ${targetUserId?.toString() ?? null}::uuid,
      ${targetMembershipId?.toString() ?? null}::uuid,
      ${scope}::text
    ) as locked
  `);
  return rows.rows[0]?.locked === true;
}

async function accountIsActive(database: PostgresQueryExecutor, userId: Uuid) {
  const rows = await database.execute<{ active: boolean }>(sql`
    select active from public.application_user where id = ${userId.toString()}::uuid
  `);
  return rows.rows[0]?.active === true;
}

async function membershipRows(
  database: PostgresQueryExecutor,
  householdId: Uuid,
  targetMembershipId: HouseholdMembershipId | null,
  actorUserId: ApplicationUserId | null = null,
): Promise<HouseholdCommandMembership[]> {
  const rows = await database.execute<MembershipRow>(sql`
    select membership.id::text as id, membership.household_id::text as household_id,
           membership.application_user_id::text as application_user_id,
           membership.role, membership.role_version, membership.is_selected,
           membership.created_at::text as created_at, membership.ended_at::text as ended_at,
           membership.ended_by_user_id::text as ended_by_user_id, membership.end_reason,
           account.active as account_active
      from public.household_membership as membership
      join public.application_user as account on account.id = membership.application_user_id
     where membership.household_id = ${householdId.toString()}::uuid
       and (${actorUserId?.toString() ?? null}::uuid is null or (membership.ended_at is null and (membership.role = 'administrator' or membership.application_user_id = ${actorUserId?.toString() ?? null}::uuid)) or membership.id = ${targetMembershipId?.toString() ?? null}::uuid)
     order by membership.application_user_id, membership.created_at, membership.id
  `);
  return rows.rows.map(mapMembership);
}

async function accountMembershipRows(
  database: PostgresQueryExecutor,
  applicationUserId: Uuid,
): Promise<HouseholdSelectionCommandState["memberships"]> {
  const rows = await database.execute<
    MembershipRow & { household_name: string }
  >(sql`
    select membership.id::text as id, membership.household_id::text as household_id,
           membership.application_user_id::text as application_user_id,
           membership.role, membership.role_version, membership.is_selected,
           membership.created_at::text as created_at, membership.ended_at::text as ended_at,
           membership.ended_by_user_id::text as ended_by_user_id, membership.end_reason,
           account.active as account_active, household.name as household_name
      from public.household_membership as membership
      join public.application_user as account on account.id = membership.application_user_id
      join public.household as household on household.id = membership.household_id
     where membership.application_user_id = ${applicationUserId.toString()}::uuid
       and membership.ended_at is null
     order by membership.created_at, membership.id
  `);
  return rows.rows.map((row) => ({
    household: persistedHousehold(row.household_id, row.household_name),
    membership: mapMembership(row).membership,
  }));
}

async function household(database: PostgresQueryExecutor, householdId: Uuid) {
  const rows = await database.execute<{ id: string; name: string }>(sql`
    select id::text as id, name from public.household where id = ${householdId.toString()}::uuid
  `);
  const row = rows.rows[0];
  return row ? persistedHousehold(row.id, row.name) : null;
}

/** Adapter whose queries and narrow writes are all bound to one Unit of Work transaction. */
export class PostgresHouseholdCommandRepository
  implements HouseholdCommandRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async lockProfileState(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
  }): Promise<HouseholdProfileCommandState> {
    const locked = await lock(
      this.database,
      input.actorUserId,
      input.householdId,
      null,
      null,
      "profile",
    );
    const accountActive = await accountIsActive(
      this.database,
      input.actorUserId,
    );
    if (!locked || !accountActive)
      return { accountActive, household: null, memberships: [] };
    return {
      accountActive,
      household: await household(this.database, input.householdId),
      memberships: await membershipRows(
        this.database,
        input.householdId,
        null,
        input.actorUserId,
      ),
    };
  }

  async lockSelectionState(
    applicationUserId: ApplicationUserId,
  ): Promise<HouseholdSelectionCommandState> {
    const locked = await lock(
      this.database,
      applicationUserId,
      null,
      null,
      null,
      "selection",
    );
    const accountActive =
      locked && (await accountIsActive(this.database, applicationUserId));
    return {
      accountActive,
      memberships: accountActive
        ? await accountMembershipRows(this.database, applicationUserId)
        : [],
    };
  }

  async lockMembershipState(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
    targetUserId: ApplicationUserId;
    targetMembershipId: HouseholdMembershipId;
  }): Promise<HouseholdMembershipCommandState> {
    const locked = await lock(
      this.database,
      input.actorUserId,
      input.householdId,
      input.targetUserId,
      input.targetMembershipId,
      "membership",
    );
    const actorActive = await accountIsActive(this.database, input.actorUserId);
    if (!locked || !actorActive)
      return { actorActive, household: null, memberships: [] };
    return {
      actorActive,
      household: await household(this.database, input.householdId),
      memberships: await membershipRows(
        this.database,
        input.householdId,
        input.targetMembershipId,
        input.actorUserId,
      ),
    };
  }

  async persistHouseholdName(input: {
    actorUserId: ApplicationUserId;
    household: Parameters<
      HouseholdCommandRepository["persistHouseholdName"]
    >[0]["household"];
    expectedName: string;
  }) {
    const rows = await this.database.execute<{ accepted: boolean }>(sql`
      select public.persist_household_name_from_core(
        ${input.actorUserId.toString()}::uuid, ${input.household.id.toString()}::uuid,
        ${input.expectedName}, ${input.household.name.value}
      ) as accepted
    `);
    return rows.rows[0]?.accepted === true;
  }

  async persistSelection(input: {
    applicationUserId: ApplicationUserId;
    householdId: HouseholdId;
    expectedSelectedMembershipId: HouseholdMembershipId | null;
  }) {
    const rows = await this.database.execute<{ accepted: boolean }>(sql`
      select public.persist_household_selection_from_core(
        ${input.applicationUserId.toString()}::uuid, ${input.householdId.toString()}::uuid,
        ${input.expectedSelectedMembershipId?.toString() ?? null}::uuid
      ) as accepted
    `);
    return rows.rows[0]?.accepted === true;
  }

  async persistRole(
    input: Parameters<HouseholdCommandRepository["persistRole"]>[0],
  ) {
    const rows = await this.database.execute<{ accepted: boolean }>(sql`
      select public.persist_household_membership_role_from_core(
        ${input.actorUserId.toString()}::uuid, ${input.membership.householdId.toString()}::uuid,
        ${input.membership.applicationUserId.toString()}::uuid, ${input.membership.id.toString()}::uuid,
        ${input.expectedActorRoleVersion}, ${input.expectedRoleVersion}, ${input.membership.role}
      ) as accepted
    `);
    return rows.rows[0]?.accepted === true;
  }

  async persistMembershipEnd(
    input: Parameters<HouseholdCommandRepository["persistMembershipEnd"]>[0],
  ) {
    const endedAt = input.membership.endedAt;
    const reason = input.membership.endReason;
    const endedBy = input.membership.endedByUserId;
    if (!endedAt || !reason || !endedBy?.equals(input.actorUserId))
      throw new PersistedStateError("HouseholdMembership", {
        cause: new Error("Accepted end state is incomplete"),
      });
    const rows = await this.database.execute<{ accepted: boolean }>(sql`
      select public.persist_household_membership_end_from_core(
        ${input.actorUserId.toString()}::uuid, ${input.membership.householdId.toString()}::uuid,
        ${input.membership.applicationUserId.toString()}::uuid, ${input.membership.id.toString()}::uuid,
        ${input.expectedActorRoleVersion}, ${input.expectedRoleVersion}, ${reason}, ${endedAt.toISOString()}::timestamptz
      ) as accepted
    `);
    return rows.rows[0]?.accepted === true;
  }
}
