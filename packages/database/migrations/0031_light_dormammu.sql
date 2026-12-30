CREATE TABLE "household_expense" (
	"id" uuid PRIMARY KEY NOT NULL,
	"household_id" uuid NOT NULL,
	"registration_request_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" text DEFAULT 'BRL' NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"occurred_on" date NOT NULL,
	"time_zone" text NOT NULL,
	"registered_at" timestamp with time zone NOT NULL,
	"author_membership_id" uuid NOT NULL,
	"payer_membership_id" uuid NOT NULL,
	"allocation_kind" text NOT NULL,
	"agreement_id" uuid,
	"agreement_version_id" uuid,
	CONSTRAINT "household_expense_amount_check" CHECK ("household_expense"."amount" > 0 and "household_expense"."currency" = 'BRL'),
	CONSTRAINT "household_expense_description_check" CHECK (char_length(btrim("household_expense"."description")) between 1 and 140),
	CONSTRAINT "household_expense_category_check" CHECK ("household_expense"."category" in ('housing', 'utilities', 'groceries', 'transport', 'health', 'leisure', 'other')),
	CONSTRAINT "household_expense_timezone_check" CHECK ("household_expense"."time_zone" = 'America/Sao_Paulo'),
	CONSTRAINT "household_expense_allocation_kind_check" CHECK (("household_expense"."allocation_kind" in ('equal', 'custom') and "household_expense"."agreement_id" is null and "household_expense"."agreement_version_id" is null) or ("household_expense"."allocation_kind" = 'agreement' and "household_expense"."agreement_id" is not null and "household_expense"."agreement_version_id" is not null)),
	CONSTRAINT "household_expense_single_payer_check" CHECK ("household_expense"."author_membership_id" = "household_expense"."payer_membership_id")
);
--> statement-breakpoint
CREATE TABLE "household_expense_allocation" (
	"expense_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"application_user_id" uuid NOT NULL,
	"weight_basis_points" integer,
	"amount" numeric(18, 2) NOT NULL,
	CONSTRAINT "household_expense_allocation_amount_check" CHECK ("household_expense_allocation"."amount" >= 0 and ("household_expense_allocation"."weight_basis_points" is null or "household_expense_allocation"."weight_basis_points" between 1 and 10000))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "household_membership_scope_household_uidx" ON "household_membership" USING btree ("id","household_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "household_expense_scope_uidx" ON "household_expense" USING btree ("id","household_id");
--> statement-breakpoint
ALTER TABLE "household_expense" ADD CONSTRAINT "household_expense_household_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_expense" ADD CONSTRAINT "household_expense_author_membership_fk" FOREIGN KEY ("author_membership_id","household_id") REFERENCES "public"."household_membership"("id","household_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_expense" ADD CONSTRAINT "household_expense_payer_membership_fk" FOREIGN KEY ("payer_membership_id","household_id") REFERENCES "public"."household_membership"("id","household_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_expense" ADD CONSTRAINT "household_expense_agreement_version_fk" FOREIGN KEY ("agreement_version_id","agreement_id") REFERENCES "public"."household_agreement_version"("id","agreement_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_expense_allocation" ADD CONSTRAINT "household_expense_allocation_expense_fk" FOREIGN KEY ("expense_id","household_id") REFERENCES "public"."household_expense"("id","household_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_expense_allocation" ADD CONSTRAINT "household_expense_allocation_membership_fk" FOREIGN KEY ("membership_id","household_id","application_user_id") REFERENCES "public"."household_membership"("id","household_id","application_user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "household_expense_request_uidx" ON "household_expense" USING btree ("household_id","author_membership_id","registration_request_id");--> statement-breakpoint
CREATE INDEX "household_expense_period_idx" ON "household_expense" USING btree ("household_id","occurred_on","registered_at");--> statement-breakpoint
CREATE UNIQUE INDEX "household_expense_allocation_expense_member_uidx" ON "household_expense_allocation" USING btree ("expense_id","membership_id");--> statement-breakpoint
CREATE INDEX "household_expense_allocation_member_idx" ON "household_expense_allocation" USING btree ("membership_id","expense_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.household_expense_snapshot(p_expense_id uuid)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id', expense.id,
    'householdId', expense.household_id,
    'amount', expense.amount::text,
    'currency', expense.currency,
    'description', expense.description,
    'category', expense.category,
    'occurredOn', expense.occurred_on::text,
    'timeZone', expense.time_zone,
    'registeredAt', expense.registered_at,
    'authorMembershipId', expense.author_membership_id,
    'payerMembershipId', expense.payer_membership_id,
    'allocationKind', expense.allocation_kind,
    'agreementId', expense.agreement_id,
    'agreementVersionId', expense.agreement_version_id,
    'allocations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'membershipId', allocation.membership_id,
        'applicationUserId', allocation.application_user_id,
        'weightBasisPoints', allocation.weight_basis_points,
        'amount', allocation.amount::text
      ) ORDER BY allocation.membership_id)
        FROM public.household_expense_allocation AS allocation
       WHERE allocation.expense_id = expense.id
    ), '[]'::jsonb)
  )
    FROM public.household_expense AS expense
   WHERE expense.id = p_expense_id
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lock_household_expense_registration_from_core(
  p_actor_user_id uuid,
  p_household_id uuid,
  p_request_id uuid,
  p_participant_ids uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE actor_active boolean := false;
DECLARE household_exists boolean := false;
DECLARE selected_id uuid;
DECLARE membership_facts jsonb := '[]'::jsonb;
DECLARE replay_id uuid;
BEGIN
  actor_active := public.lock_active_application_user(p_actor_user_id);
  IF NOT actor_active THEN
    RETURN jsonb_build_object('accountActive', false, 'householdExists', false,
      'selectedMembershipId', NULL, 'memberships', '[]'::jsonb, 'replay', NULL);
  END IF;

  PERFORM household.id
    FROM public.household AS household
   WHERE household.id = p_household_id
   FOR UPDATE;
  household_exists := FOUND;
  IF NOT household_exists THEN
    RETURN jsonb_build_object('accountActive', true, 'householdExists', false,
      'selectedMembershipId', NULL, 'memberships', '[]'::jsonb, 'replay', NULL);
  END IF;

  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND (membership.application_user_id = p_actor_user_id
       OR membership.id = ANY(coalesce(p_participant_ids, ARRAY[]::uuid[])))
   ORDER BY membership.application_user_id, membership.id
   FOR UPDATE;

  SELECT membership.id INTO selected_id
    FROM public.household_membership AS membership
   WHERE membership.household_id = p_household_id
     AND membership.application_user_id = p_actor_user_id
     AND membership.is_selected
     AND membership.ended_at IS NULL;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'accountActive', coalesce(account.active, false),
      'membership', CASE WHEN membership.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', membership.id,
        'householdId', membership.household_id,
        'applicationUserId', membership.application_user_id,
        'role', membership.role,
        'roleVersion', membership.role_version,
        'selected', membership.is_selected,
        'createdAt', membership.created_at,
        'endedAt', membership.ended_at,
        'endedByUserId', membership.ended_by_user_id,
        'endReason', membership.end_reason
      ) END
    ) ORDER BY requested.id), '[]'::jsonb)
    INTO membership_facts
    FROM (
      SELECT unnest(coalesce(p_participant_ids, ARRAY[]::uuid[])) AS id
      UNION
      SELECT selected_id WHERE selected_id IS NOT NULL
    ) AS requested
    LEFT JOIN public.household_membership AS membership
      ON membership.id = requested.id AND membership.household_id = p_household_id
    LEFT JOIN public.application_user AS account
      ON account.id = membership.application_user_id;

  IF selected_id IS NOT NULL THEN
    SELECT expense.id INTO replay_id
      FROM public.household_expense AS expense
     WHERE expense.household_id = p_household_id
       AND expense.author_membership_id = selected_id
       AND expense.registration_request_id = p_request_id;
  END IF;

  RETURN jsonb_build_object(
    'accountActive', actor_active,
    'householdExists', household_exists,
    'selectedMembershipId', selected_id,
    'memberships', membership_facts,
    'replay', CASE WHEN replay_id IS NULL THEN NULL
      ELSE public.household_expense_snapshot(replay_id) END
  );
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.persist_household_expense_from_core(
  p_actor_user_id uuid, p_request_id uuid, p_snapshot jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_household_id uuid;
DECLARE v_expense_id uuid;
DECLARE v_author_membership_id uuid;
DECLARE v_allocation_kind text;
DECLARE v_amount numeric(18,2);
DECLARE v_occurred_on date;
DECLARE v_day_start timestamptz;
DECLARE v_day_end timestamptz;
DECLARE v_allocation_count integer;
DECLARE v_allocation_total numeric(18,2);
DECLARE v_weighted_count integer;
DECLARE v_unweighted_count integer;
DECLARE v_weight_total integer;
DECLARE v_agreement_id uuid;
DECLARE v_agreement_version_id uuid;
BEGIN
  IF jsonb_typeof(p_snapshot) <> 'object'
     OR jsonb_typeof(p_snapshot->'allocations') <> 'array' THEN RETURN false; END IF;
  v_household_id := (p_snapshot->>'householdId')::uuid;
  v_expense_id := (p_snapshot->>'expenseId')::uuid;
  v_author_membership_id := (p_snapshot->>'authorMembershipId')::uuid;
  v_allocation_kind := p_snapshot->>'allocationKind';
  v_amount := (p_snapshot->>'amount')::numeric(18,2);
  v_occurred_on := (p_snapshot->>'occurredOn')::date;
  v_agreement_id := nullif(p_snapshot->>'agreementId', '')::uuid;
  v_agreement_version_id := nullif(p_snapshot->>'agreementVersionId', '')::uuid;
  IF p_snapshot->>'timeZone' <> 'America/Sao_Paulo'
     OR p_snapshot->>'payerMembershipId' <> p_snapshot->>'authorMembershipId'
     OR v_amount <= 0 THEN RETURN false; END IF;

  IF NOT public.lock_active_application_user(p_actor_user_id) THEN RETURN false; END IF;
  PERFORM household.id FROM public.household AS household
   WHERE household.id = v_household_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM membership.id
    FROM public.household_membership AS membership
   WHERE membership.household_id = v_household_id
     AND (membership.id = v_author_membership_id OR membership.id IN (
       SELECT (entry->>'membershipId')::uuid
         FROM jsonb_array_elements(p_snapshot->'allocations') AS entry
     ))
   ORDER BY membership.application_user_id, membership.id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.household_membership AS author
    JOIN public.application_user AS account
      ON account.id = author.application_user_id AND account.active
    WHERE author.id = v_author_membership_id
      AND author.household_id = v_household_id
      AND author.application_user_id = p_actor_user_id
      AND author.is_selected AND author.ended_at IS NULL
  ) THEN RETURN false; END IF;

  v_day_start := v_occurred_on::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_day_end := (v_occurred_on + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
  IF v_occurred_on > (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date THEN RETURN false; END IF;

  SELECT count(*), coalesce(sum((entry->>'amount')::numeric), 0),
         count(*) FILTER (WHERE entry->'weightBasisPoints' <> 'null'::jsonb),
         count(*) FILTER (WHERE entry->'weightBasisPoints' = 'null'::jsonb),
         coalesce(sum((entry->>'weightBasisPoints')::integer)
           FILTER (WHERE entry->'weightBasisPoints' <> 'null'::jsonb), 0)
    INTO v_allocation_count, v_allocation_total, v_weighted_count,
         v_unweighted_count, v_weight_total
    FROM jsonb_array_elements(p_snapshot->'allocations') AS entry;
  IF v_allocation_count < 1 OR v_allocation_count > 50
     OR v_allocation_total <> v_amount THEN RETURN false; END IF;
  IF (v_allocation_kind = 'equal' AND (v_weighted_count <> 0 OR v_unweighted_count <> v_allocation_count))
     OR (v_allocation_kind IN ('custom', 'agreement') AND (v_weighted_count <> v_allocation_count OR v_weight_total <> 10000))
     OR v_allocation_kind NOT IN ('equal', 'custom', 'agreement') THEN RETURN false; END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_snapshot->'allocations') AS entry
    LEFT JOIN public.household_membership AS participant
      ON participant.id = (entry->>'membershipId')::uuid
     AND participant.household_id = v_household_id
    LEFT JOIN public.application_user AS account
      ON account.id = participant.application_user_id AND account.active
    WHERE participant.id IS NULL OR account.id IS NULL
       OR participant.ended_at IS NOT NULL OR participant.created_at > v_day_start
  ) THEN RETURN false; END IF;

  IF v_allocation_kind = 'agreement' THEN
    IF v_agreement_id IS NULL OR v_agreement_version_id IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.household_agreement_version AS version
        JOIN public.household_agreement AS agreement ON agreement.id = version.agreement_id
       WHERE version.id = v_agreement_version_id
         AND version.agreement_id = v_agreement_id
         AND agreement.household_id = v_household_id
         AND version.state IN ('active', 'superseded')
         AND version.effective_from < v_day_end
         AND (version.effective_until IS NULL OR version.effective_until > v_day_start)
         AND NOT EXISTS (
           SELECT 1 FROM public.household_agreement_participant AS current_participant
           JOIN public.household_agreement_version AS current_version
             ON current_version.id = current_participant.version_id
           WHERE current_version.agreement_id = v_agreement_id
             AND current_version.state = 'active'
             AND NOT EXISTS (
               SELECT 1 FROM public.household_membership AS current_membership
                WHERE current_membership.id = current_participant.membership_id
                  AND current_membership.ended_at IS NULL
             )
         )
    ) THEN RETURN false; END IF;
    IF (SELECT count(*) FROM public.household_agreement_participant
         WHERE version_id = v_agreement_version_id) <> v_allocation_count
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_snapshot->'allocations') AS entry
         LEFT JOIN public.household_agreement_participant AS term
           ON term.version_id = v_agreement_version_id
          AND term.membership_id = (entry->>'membershipId')::uuid
          AND term.weight_basis_points = (entry->>'weightBasisPoints')::integer
         WHERE term.membership_id IS NULL
       ) THEN RETURN false; END IF;
  ELSIF v_agreement_id IS NOT NULL OR v_agreement_version_id IS NOT NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_snapshot->'allocations') AS entry
    GROUP BY (entry->>'membershipId')::uuid HAVING count(*) > 1
  ) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM public.household_expense AS existing
     WHERE existing.household_id = v_household_id
       AND existing.author_membership_id = v_author_membership_id
       AND existing.registration_request_id = p_request_id
  ) THEN RETURN false; END IF;

  INSERT INTO public.household_expense (
    id, household_id, registration_request_id, amount, currency, description,
    category, occurred_on, time_zone, registered_at, author_membership_id,
    payer_membership_id, allocation_kind, agreement_id, agreement_version_id
  ) VALUES (
    v_expense_id, v_household_id, p_request_id, v_amount, 'BRL',
    p_snapshot->>'description', p_snapshot->>'category', v_occurred_on,
    'America/Sao_Paulo', (p_snapshot->>'registeredAt')::timestamptz,
    v_author_membership_id, (p_snapshot->>'payerMembershipId')::uuid,
    v_allocation_kind, v_agreement_id, v_agreement_version_id
  );
  INSERT INTO public.household_expense_allocation (
    expense_id, household_id, membership_id, application_user_id,
    weight_basis_points, amount
  )
  SELECT v_expense_id, v_household_id, (entry->>'membershipId')::uuid,
         participant.application_user_id,
         nullif(entry->>'weightBasisPoints', 'null')::integer,
         (entry->>'amount')::numeric(18,2)
    FROM jsonb_array_elements(p_snapshot->'allocations') AS entry
    JOIN public.household_membership AS participant
      ON participant.id = (entry->>'membershipId')::uuid
     AND participant.household_id = v_household_id;
  RETURN true;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.list_my_household_expenses(
  p_actor_user_id uuid, p_from date, p_until date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE selected_id uuid;
DECLARE selected_household_id uuid;
DECLARE result jsonb;
BEGIN
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN
    RETURN jsonb_build_object('status', 'not-authorized');
  END IF;
  SELECT membership.id, membership.household_id
    INTO selected_id, selected_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_actor_user_id
     AND membership.is_selected AND membership.ended_at IS NULL;
  IF selected_id IS NULL THEN
    RETURN jsonb_build_object('status', 'not-member');
  END IF;
  SELECT coalesce(jsonb_agg(public.household_expense_snapshot(expense.id)
       ORDER BY expense.occurred_on DESC, expense.registered_at DESC, expense.id), '[]'::jsonb)
    INTO result
    FROM public.household_expense AS expense
   WHERE expense.household_id = selected_household_id
     AND expense.occurred_on BETWEEN p_from AND p_until
     AND (expense.author_membership_id = selected_id OR EXISTS (
       SELECT 1 FROM public.household_expense_allocation AS allocation
        WHERE allocation.expense_id = expense.id
          AND allocation.membership_id = selected_id
     ));
  RETURN jsonb_build_object(
    'status', 'available', 'householdId', selected_household_id, 'expenses', result
  );
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.get_my_household_expense(
  p_actor_user_id uuid, p_expense_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE selected_id uuid;
DECLARE selected_household_id uuid;
DECLARE result jsonb;
BEGIN
  IF NOT public.lock_active_application_user(p_actor_user_id) THEN
    RETURN jsonb_build_object('status', 'not-authorized');
  END IF;
  SELECT membership.id, membership.household_id
    INTO selected_id, selected_household_id
    FROM public.household_membership AS membership
   WHERE membership.application_user_id = p_actor_user_id
     AND membership.is_selected AND membership.ended_at IS NULL;
  IF selected_id IS NULL THEN
    RETURN jsonb_build_object('status', 'not-member');
  END IF;
  SELECT public.household_expense_snapshot(expense.id) INTO result
    FROM public.household_expense AS expense
   WHERE expense.id = p_expense_id
     AND expense.household_id = selected_household_id
     AND (expense.author_membership_id = selected_id OR EXISTS (
       SELECT 1 FROM public.household_expense_allocation AS allocation
        WHERE allocation.expense_id = expense.id
          AND allocation.membership_id = selected_id
     ));
  IF result IS NULL THEN RETURN jsonb_build_object('status', 'not-found'); END IF;
  RETURN jsonb_build_object('status', 'available', 'householdId', selected_household_id,
    'expense', result);
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.household_expense_snapshot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lock_household_expense_registration_from_core(uuid, uuid, uuid, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.persist_household_expense_from_core(uuid, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_my_household_expenses(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_household_expense(uuid, uuid) FROM PUBLIC;
