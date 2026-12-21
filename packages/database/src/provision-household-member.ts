import type pg from "pg";

export type ProvisionHouseholdMemberInput = {
  identitySubject: string;
  householdId: string;
  role: "administrator" | "member";
};

export type ProvisionHouseholdMemberResult = "provisioned" | "already-member";

export class HouseholdProvisioningRejected extends Error {
  constructor(
    readonly reason:
      | "account-unavailable"
      | "household-unavailable"
      | "invalid-input"
      | "membership-conflict",
  ) {
    super(reason);
  }
}

/** Operator-only membership attachment. Callers must use a local admin connection. */
export async function provisionHouseholdMember(
  client: Pick<pg.Client, "query">,
  input: ProvisionHouseholdMemberInput,
): Promise<ProvisionHouseholdMemberResult> {
  if (
    input.identitySubject.length === 0 ||
    input.identitySubject.length > 255 ||
    input.identitySubject.trim() !== input.identitySubject ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.householdId,
    )
  )
    throw new HouseholdProvisioningRejected("account-unavailable");
  if (input.role !== "administrator" && input.role !== "member")
    throw new HouseholdProvisioningRejected("invalid-input");

  await client.query("begin");
  try {
    const lookup = await client.query<{ id: string }>(
      "select id::text as id from application_user where identity_subject = $1",
      [input.identitySubject],
    );
    const applicationUserId = lookup.rows[0]?.id;
    if (!applicationUserId)
      throw new HouseholdProvisioningRejected("account-unavailable");

    await client.query(
      "select pg_advisory_xact_lock(hashtextextended($1, 4815162342))",
      [applicationUserId],
    );
    const active = await client.query(
      `select 1 from application_user
       where id = $1::uuid and identity_subject = $2 and active
       for share`,
      [applicationUserId, input.identitySubject],
    );
    if (!active.rows[0])
      throw new HouseholdProvisioningRejected("account-unavailable");

    const household = await client.query(
      "select 1 from household where id = $1::uuid for share",
      [input.householdId],
    );
    if (!household.rows[0])
      throw new HouseholdProvisioningRejected("household-unavailable");

    const existing = await client.query<{ role: string }>(
      `select role from household_membership
       where household_id = $1::uuid and application_user_id = $2::uuid`,
      [input.householdId, applicationUserId],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].role !== input.role)
        throw new HouseholdProvisioningRejected("membership-conflict");
      await client.query("commit");
      return "already-member";
    }

    const hasSelection = await client.query(
      `select 1 from household_membership
       where application_user_id = $1::uuid and is_selected
       limit 1`,
      [applicationUserId],
    );
    if (!hasSelection.rows[0]) {
      await client.query(
        `update household_membership
         set is_selected = true
         where (household_id, application_user_id) = (
           select household_id, application_user_id
           from household_membership
           where application_user_id = $1::uuid
           order by created_at asc, household_id asc
           limit 1
         )`,
        [applicationUserId],
      );
    }

    await client.query(
      `insert into household_membership (
         household_id, application_user_id, role, creation_request_key, is_selected
       ) values (
         $1::uuid, $2::uuid, $3, null,
         not exists (
           select 1 from household_membership
           where application_user_id = $2::uuid and is_selected
         )
       )`,
      [input.householdId, applicationUserId, input.role],
    );
    await client.query("commit");
    return "provisioned";
  } catch (error) {
    await client.query("rollback");
    if (error instanceof HouseholdProvisioningRejected) throw error;
    throw new Error("Household membership provisioning failed");
  }
}
