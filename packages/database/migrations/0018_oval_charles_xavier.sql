CREATE TABLE "household_agreement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"household_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "household_agreement_household_id_unique" UNIQUE("household_id")
);
--> statement-breakpoint
CREATE TABLE "household_agreement_participant" (
	"version_id" uuid NOT NULL,
	"agreement_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"application_user_id" uuid NOT NULL,
	"weight_basis_points" integer NOT NULL,
	"consent" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "household_agreement_participant_weight_check" CHECK ("household_agreement_participant"."weight_basis_points" between 1 and 9999),
	CONSTRAINT "household_agreement_participant_consent_check" CHECK (("household_agreement_participant"."consent" = 'pending' and "household_agreement_participant"."decided_at" is null) or ("household_agreement_participant"."consent" in ('confirmed', 'rejected') and "household_agreement_participant"."decided_at" is not null)),
	CONSTRAINT "household_agreement_participant_consent_value_check" CHECK ("household_agreement_participant"."consent" in ('pending', 'confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "household_agreement_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"agreement_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"state" text NOT NULL,
	"proposed_by_user_id" uuid NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"effective_from" timestamp with time zone,
	"effective_until" timestamp with time zone,
	"terminal_at" timestamp with time zone,
	CONSTRAINT "household_agreement_version_state_check" CHECK ("household_agreement_version"."state" in ('proposed', 'active', 'superseded', 'rejected', 'withdrawn')),
	CONSTRAINT "household_agreement_version_effective_state_check" CHECK (("household_agreement_version"."state" in ('active', 'superseded') and "household_agreement_version"."effective_from" is not null) or ("household_agreement_version"."state" in ('proposed', 'rejected', 'withdrawn') and "household_agreement_version"."effective_from" is null)),
	CONSTRAINT "household_agreement_version_interval_check" CHECK ("household_agreement_version"."effective_until" is null or ("household_agreement_version"."state" = 'superseded' and "household_agreement_version"."effective_from" < "household_agreement_version"."effective_until")),
	CONSTRAINT "household_agreement_version_terminal_check" CHECK (("household_agreement_version"."state" in ('rejected', 'withdrawn') and "household_agreement_version"."terminal_at" is not null) or ("household_agreement_version"."state" not in ('rejected', 'withdrawn') and "household_agreement_version"."terminal_at" is null))
);
--> statement-breakpoint
ALTER TABLE "household_agreement" ADD CONSTRAINT "household_agreement_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_agreement" ADD CONSTRAINT "household_agreement_created_by_user_id_application_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_agreement_version" ADD CONSTRAINT "household_agreement_version_agreement_id_household_agreement_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."household_agreement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_agreement_version" ADD CONSTRAINT "household_agreement_version_proposed_by_user_id_application_user_id_fk" FOREIGN KEY ("proposed_by_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "household_agreement_participant_period_uidx" ON "household_agreement_participant" USING btree ("version_id","membership_id");--> statement-breakpoint
CREATE INDEX "household_agreement_participant_user_idx" ON "household_agreement_participant" USING btree ("application_user_id","version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "household_agreement_version_number_uidx" ON "household_agreement_version" USING btree ("agreement_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "household_agreement_version_scope_uidx" ON "household_agreement_version" USING btree ("id","agreement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "household_agreement_one_pending_uidx" ON "household_agreement_version" USING btree ("agreement_id") WHERE "household_agreement_version"."state" = 'proposed';--> statement-breakpoint
CREATE UNIQUE INDEX "household_agreement_one_active_uidx" ON "household_agreement_version" USING btree ("agreement_id") WHERE "household_agreement_version"."state" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "household_membership_scope_identity_uidx" ON "household_membership" USING btree ("id","household_id","application_user_id");
