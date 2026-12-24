import type {
  ApplicationUser,
  ApplicationUserRepository,
  IdentitySubject,
} from "@home-os/core/identity";
import type { PostgresQueryExecutor } from "@home-os/database";
import { sql } from "drizzle-orm";
import {
  applicationUserFromRow,
  type PersistedApplicationUser,
} from "./application-user.mapper";

export class PostgresApplicationUserRepository
  implements ApplicationUserRepository
{
  constructor(private readonly database: PostgresQueryExecutor) {}

  async findByIdentitySubject(
    subject: IdentitySubject,
  ): Promise<ApplicationUser | undefined> {
    const result = await this.database.execute<PersistedApplicationUser>(sql`
      select id::text as id, identity_subject, active
      from application_user where identity_subject = ${subject.value} limit 1
    `);
    const row = result.rows[0];
    if (!row) return undefined;
    return applicationUserFromRow(row);
  }
}
