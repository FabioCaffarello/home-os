CREATE TABLE "household_onboarding" (
	"application_user_id" uuid PRIMARY KEY NOT NULL,
	"household_id" uuid NOT NULL,
	"request_key" text NOT NULL,
	"household_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_onboarding_request_key_check" CHECK (length("household_onboarding"."request_key") between 1 and 128),
	CONSTRAINT "household_onboarding_name_length_check" CHECK (char_length("household_onboarding"."household_name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "household_membership" ADD COLUMN "is_selected" boolean DEFAULT false NOT NULL;--> statement-breakpoint
WITH ranked_memberships AS (
  SELECT application_user_id, household_id,
         row_number() OVER (
           PARTITION BY application_user_id
           ORDER BY created_at ASC, household_id ASC
         ) AS position
    FROM household_membership
)
UPDATE household_membership AS membership
   SET is_selected = true
  FROM ranked_memberships AS ranked
 WHERE ranked.position = 1
   AND membership.application_user_id = ranked.application_user_id
   AND membership.household_id = ranked.household_id;--> statement-breakpoint
INSERT INTO household_onboarding (
  application_user_id, household_id, request_key, household_name
)
SELECT membership.application_user_id, membership.household_id,
       membership.creation_request_key, household.name
  FROM household_membership AS membership
  JOIN household ON household.id = membership.household_id
 WHERE membership.creation_request_key IS NOT NULL;--> statement-breakpoint
ALTER TABLE "household_onboarding" ADD CONSTRAINT "household_onboarding_application_user_id_application_user_id_fk" FOREIGN KEY ("application_user_id") REFERENCES "public"."application_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_onboarding" ADD CONSTRAINT "household_onboarding_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "household_membership_selected_user_uidx" ON "household_membership" USING btree ("application_user_id") WHERE "household_membership"."is_selected";
