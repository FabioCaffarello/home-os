import { ApplicationUser, IdentitySubject } from "@home-os/core";
import type { ApplicationUserRepository } from "@home-os/core";
import { Uuid } from "@home-os/kernel";
import { sql } from "drizzle-orm";
import type { openDatabase } from "@home-os/database";

type Database = ReturnType<typeof openDatabase>["db"];

export class PostgresApplicationUserRepository
  implements ApplicationUserRepository
{
  constructor(private readonly database: Database) {}

  async findByIdentitySubject(
    subject: IdentitySubject,
  ): Promise<ApplicationUser | undefined> {
    const result = await this.database.execute<{
      id: string;
      identity_subject: string;
      active: boolean;
    }>(sql`
      select id::text as id, identity_subject, active
      from application_user
      where identity_subject = ${subject.value}
      limit 1
    `);
    const row = result.rows[0];
    if (!row) return undefined;

    const storedSubject = IdentitySubject.parse(row.identity_subject);
    if (!storedSubject.ok)
      throw new Error("Stored application identity is invalid");
    return new ApplicationUser(
      new Uuid(row.id),
      storedSubject.value,
      row.active,
    );
  }
}
