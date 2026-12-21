import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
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

export const household = pgTable(
  "household",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "household_name_length_check",
      sql`char_length(${table.name}) between 1 and 80`,
    ),
  ],
);

/** Roles and access exist only on the household-user relationship. */
export const householdMembership = pgTable(
  "household_membership",
  {
    householdId: uuid("household_id")
      .notNull()
      .references(() => household.id),
    applicationUserId: uuid("application_user_id")
      .notNull()
      .references(() => applicationUser.id),
    role: text("role").notNull(),
    creationRequestKey: text("creation_request_key"),
    isSelected: boolean("is_selected").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.householdId, table.applicationUserId] }),
    index("household_membership_user_created_idx").on(
      table.applicationUserId,
      table.createdAt.desc(),
    ),
    uniqueIndex("household_membership_creation_request_uidx")
      .on(table.applicationUserId, table.creationRequestKey)
      .where(sql`${table.creationRequestKey} is not null`),
    uniqueIndex("household_membership_selected_user_uidx")
      .on(table.applicationUserId)
      .where(sql`${table.isSelected}`),
    check(
      "household_membership_role_check",
      sql`${table.role} in ('administrator', 'member')`,
    ),
    check(
      "household_membership_request_key_check",
      sql`${table.creationRequestKey} is null or length(${table.creationRequestKey}) between 1 and 128`,
    ),
  ],
);

/** Permanent record of the one self-service household created per account. */
export const householdOnboarding = pgTable(
  "household_onboarding",
  {
    applicationUserId: uuid("application_user_id")
      .primaryKey()
      .references(() => applicationUser.id),
    householdId: uuid("household_id")
      .notNull()
      .references(() => household.id),
    requestKey: text("request_key").notNull(),
    householdName: text("household_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "household_onboarding_request_key_check",
      sql`length(${table.requestKey}) between 1 and 128`,
    ),
    check(
      "household_onboarding_name_length_check",
      sql`char_length(${table.householdName}) between 1 and 80`,
    ),
  ],
);
