import { sql } from "drizzle-orm";
import {
  boolean,
  bigserial,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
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
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => household.id),
    applicationUserId: uuid("application_user_id")
      .notNull()
      .references(() => applicationUser.id),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedByUserId: uuid("ended_by_user_id").references(
      () => applicationUser.id,
    ),
    endReason: text("end_reason"),
    role: text("role").notNull(),
    roleVersion: integer("role_version").notNull().default(1),
    creationRequestKey: text("creation_request_key"),
    isSelected: boolean("is_selected").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("household_membership_scope_identity_uidx").on(
      table.id,
      table.householdId,
      table.applicationUserId,
    ),
    index("household_membership_user_created_idx").on(
      table.applicationUserId,
      table.createdAt.desc(),
    ),
    uniqueIndex("household_membership_creation_request_uidx")
      .on(table.applicationUserId, table.creationRequestKey)
      .where(sql`${table.creationRequestKey} is not null`),
    uniqueIndex("household_membership_selected_user_uidx")
      .on(table.applicationUserId)
      .where(sql`${table.isSelected} and ${table.endedAt} is null`),
    uniqueIndex("household_membership_active_household_user_uidx")
      .on(table.householdId, table.applicationUserId)
      .where(sql`${table.endedAt} is null`),
    check(
      "household_membership_role_check",
      sql`${table.role} in ('administrator', 'member')`,
    ),
    check(
      "household_membership_role_version_check",
      sql`${table.roleVersion} > 0`,
    ),
    check(
      "household_membership_request_key_check",
      sql`${table.creationRequestKey} is null or length(${table.creationRequestKey}) between 1 and 128`,
    ),
    check(
      "household_membership_end_state_check",
      sql`(${table.endedAt} is null and ${table.endedByUserId} is null and ${table.endReason} is null) or (${table.endedAt} is not null and ${table.endedByUserId} is not null and ${table.endReason} is not null and ${table.endReason} in ('admin-removed', 'voluntary-exit'))`,
    ),
    check(
      "household_membership_period_bounds_check",
      sql`${table.endedAt} is null or ${table.endedAt} >= ${table.createdAt}`,
    ),
    check(
      "household_membership_ended_not_selected_check",
      sql`${table.endedAt} is null or not ${table.isSelected}`,
    ),
  ],
);

/** One shared-expense agreement per Household; terms live in immutable versions. */
export const householdAgreement = pgTable(
  "household_agreement",
  {
    id: uuid("id").primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .unique()
      .references(() => household.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => applicationUser.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("household_agreement_scope_uidx").on(
      table.id,
      table.householdId,
    ),
  ],
);

export const householdAgreementVersion = pgTable(
  "household_agreement_version",
  {
    id: uuid("id").primaryKey(),
    agreementId: uuid("agreement_id")
      .notNull()
      .references(() => householdAgreement.id),
    version: integer("version").notNull(),
    state: text("state").notNull(),
    proposedByUserId: uuid("proposed_by_user_id")
      .notNull()
      .references(() => applicationUser.id),
    proposedAt: timestamp("proposed_at", { withTimezone: true }).notNull(),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }),
    effectiveUntil: timestamp("effective_until", { withTimezone: true }),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("household_agreement_version_number_uidx").on(
      table.agreementId,
      table.version,
    ),
    uniqueIndex("household_agreement_version_scope_uidx").on(
      table.id,
      table.agreementId,
    ),
    uniqueIndex("household_agreement_one_pending_uidx")
      .on(table.agreementId)
      .where(sql`${table.state} = 'proposed'`),
    uniqueIndex("household_agreement_one_active_uidx")
      .on(table.agreementId)
      .where(sql`${table.state} = 'active'`),
    check(
      "household_agreement_version_state_check",
      sql`${table.state} in ('proposed', 'active', 'superseded', 'rejected', 'withdrawn')`,
    ),
    check(
      "household_agreement_version_effective_state_check",
      sql`(${table.state} in ('active', 'superseded') and ${table.effectiveFrom} is not null) or (${table.state} in ('proposed', 'rejected', 'withdrawn') and ${table.effectiveFrom} is null)`,
    ),
    check(
      "household_agreement_version_interval_check",
      sql`${table.effectiveUntil} is null or (${table.state} = 'superseded' and ${table.effectiveFrom} < ${table.effectiveUntil})`,
    ),
    check(
      "household_agreement_version_terminal_check",
      sql`(${table.state} in ('rejected', 'withdrawn') and ${table.terminalAt} is not null) or (${table.state} not in ('rejected', 'withdrawn') and ${table.terminalAt} is null)`,
    ),
  ],
);

export const householdAgreementParticipant = pgTable(
  "household_agreement_participant",
  {
    versionId: uuid("version_id").notNull(),
    agreementId: uuid("agreement_id").notNull(),
    householdId: uuid("household_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    applicationUserId: uuid("application_user_id").notNull(),
    weightBasisPoints: integer("weight_basis_points").notNull(),
    consent: text("consent").notNull().default("pending"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "household_agreement_participant_weight_check",
      sql`${table.weightBasisPoints} between 1 and 9999`,
    ),
    check(
      "household_agreement_participant_consent_check",
      sql`(${table.consent} = 'pending' and ${table.decidedAt} is null) or (${table.consent} in ('confirmed', 'rejected') and ${table.decidedAt} is not null)`,
    ),
    check(
      "household_agreement_participant_consent_value_check",
      sql`${table.consent} in ('pending', 'confirmed', 'rejected')`,
    ),
    foreignKey({
      name: "household_agreement_participant_version_fk",
      columns: [table.versionId, table.agreementId],
      foreignColumns: [
        householdAgreementVersion.id,
        householdAgreementVersion.agreementId,
      ],
    }),
    foreignKey({
      name: "household_agreement_participant_membership_fk",
      columns: [table.membershipId, table.householdId, table.applicationUserId],
      foreignColumns: [
        householdMembership.id,
        householdMembership.householdId,
        householdMembership.applicationUserId,
      ],
    }),
    foreignKey({
      name: "household_agreement_participant_agreement_fk",
      columns: [table.agreementId, table.householdId],
      foreignColumns: [householdAgreement.id, householdAgreement.householdId],
    }),
    uniqueIndex("household_agreement_participant_period_uidx").on(
      table.versionId,
      table.membershipId,
    ),
    index("household_agreement_participant_user_idx").on(
      table.applicationUserId,
      table.versionId,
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

/** Secret-bearing invitation lifecycle; plaintext codes are never persisted. */
export const householdInvitation = pgTable(
  "household_invitation",
  {
    id: uuid("id").primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => household.id),
    issuerUserId: uuid("issuer_user_id")
      .notNull()
      .references(() => applicationUser.id),
    issueRequestKey: uuid("issue_request_key").notNull(),
    claimantUserId: uuid("claimant_user_id").references(
      () => applicationUser.id,
    ),
    secretDigest: text("secret_digest").notNull().unique(),
    state: text("state").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id").references(
      () => applicationUser.id,
    ),
  },
  (table) => [
    uniqueIndex("household_invitation_issuer_request_uidx").on(
      table.issuerUserId,
      table.issueRequestKey,
    ),
    check(
      "household_invitation_digest_check",
      sql`${table.secretDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    index("household_invitation_household_state_idx").on(
      table.householdId,
      table.state,
      table.issuedAt.desc(),
    ),
    index("household_invitation_claimant_state_idx").on(
      table.claimantUserId,
      table.state,
    ),
    check(
      "household_invitation_state_check",
      sql`${table.state} in ('issued', 'claimed', 'approved', 'rejected', 'revoked', 'withdrawn')`,
    ),
    check(
      "household_invitation_dates_check",
      sql`${table.expiresAt} > ${table.issuedAt} and (${table.claimedAt} is null or ${table.claimedAt} >= ${table.issuedAt}) and (${table.decidedAt} is null or ${table.claimedAt} is not null)`,
    ),
    check(
      "household_invitation_lifecycle_check",
      sql`(${table.state} = 'issued' and ${table.claimantUserId} is null and ${table.claimedAt} is null and ${table.decidedAt} is null and ${table.decidedByUserId} is null) or (${table.state} = 'claimed' and ${table.claimantUserId} is not null and ${table.claimedAt} is not null and ${table.decidedAt} is null and ${table.decidedByUserId} is null) or (${table.state} in ('approved', 'rejected') and ${table.claimantUserId} is not null and ${table.claimedAt} is not null and ${table.decidedAt} is not null and ${table.decidedByUserId} is not null) or (${table.state} = 'revoked' and ${table.claimantUserId} is null and ${table.claimedAt} is null and ${table.decidedAt} is null and ${table.decidedByUserId} is null) or (${table.state} = 'withdrawn' and ${table.claimantUserId} is not null and ${table.claimedAt} is not null and ${table.decidedAt} is null and ${table.decidedByUserId} is null)`,
    ),
  ],
);

/** Recent invalid claims; capped by persistence after each account-serialized attempt. */
export const householdClaimAttempt = pgTable(
  "household_claim_attempt",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    applicationUserId: uuid("application_user_id")
      .notNull()
      .references(() => applicationUser.id),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("household_claim_attempt_user_time_idx").on(
      table.applicationUserId,
      table.attemptedAt.desc(),
    ),
  ],
);
