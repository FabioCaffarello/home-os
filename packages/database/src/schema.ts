import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const applicationMetadata = pgTable("application_metadata", {
  key: text("key").primaryKey(),
  formatVersion: integer("format_version").notNull(),
});

/** Local account allowlist and authorization; profile attributes remain with Clerk. */
export const applicationUser = pgTable("application_user", {
  id: uuid("id").defaultRandom().primaryKey(),
  identitySubject: text("identity_subject").notNull().unique(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
