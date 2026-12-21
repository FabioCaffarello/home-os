CREATE TABLE "household" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_name_length_check" CHECK (char_length("household"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "household_membership" (
	"household_id" uuid NOT NULL,
	"application_user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"creation_request_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_membership_household_id_application_user_id_pk" PRIMARY KEY("household_id","application_user_id"),
	CONSTRAINT "household_membership_role_check" CHECK ("household_membership"."role" in ('administrator', 'member')),
	CONSTRAINT "household_membership_request_key_check" CHECK ("household_membership"."creation_request_key" is null or length("household_membership"."creation_request_key") between 1 and 128)
);
--> statement-breakpoint
ALTER TABLE "household_membership" ADD CONSTRAINT "household_membership_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_membership" ADD CONSTRAINT "household_membership_application_user_id_application_user_id_fk" FOREIGN KEY ("application_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "household_membership_user_created_idx" ON "household_membership" USING btree ("application_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "household_membership_creation_request_uidx" ON "household_membership" USING btree ("application_user_id","creation_request_key") WHERE "household_membership"."creation_request_key" is not null;