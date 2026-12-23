CREATE OR REPLACE FUNCTION public.list_my_household_agreements(p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
DECLARE household_id_value uuid;
DECLARE membership_id_value uuid;
DECLARE agreement_row public.household_agreement%ROWTYPE;
DECLARE participant_access boolean;
DECLARE blocked_at timestamptz;
BEGIN
  SELECT membership.household_id, membership.id INTO household_id_value, membership_id_value
    FROM public.application_user AS account
    JOIN public.household_membership AS membership ON membership.application_user_id = account.id
   WHERE account.id = p_actor_id AND account.active AND membership.is_selected AND membership.ended_at IS NULL;
  IF household_id_value IS NULL THEN RETURN NULL; END IF;
  SELECT agreement.* INTO agreement_row FROM public.household_agreement AS agreement
   WHERE agreement.household_id = household_id_value;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('householdId', household_id_value, 'blocked', false, 'versions', '[]'::jsonb);
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.household_agreement_participant AS participant
     WHERE participant.application_user_id = p_actor_id
       AND participant.membership_id = membership_id_value
       AND participant.agreement_id = agreement_row.id
  ) INTO participant_access;
  IF NOT participant_access THEN RETURN NULL; END IF;
  SELECT pg_catalog.min(membership.ended_at) INTO blocked_at
    FROM public.household_agreement_version AS version
    JOIN public.household_agreement_participant AS participant ON participant.version_id = version.id
    JOIN public.household_membership AS membership ON membership.id = participant.membership_id
   WHERE version.agreement_id = agreement_row.id AND version.state = 'active'
     AND membership.ended_at IS NOT NULL;
  RETURN pg_catalog.jsonb_build_object(
    'householdId', household_id_value,
    'blocked', blocked_at IS NOT NULL,
    'blockedAt', blocked_at,
    'versions', coalesce((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', version.id,
        'agreementId', version.agreement_id,
        'householdId', agreement_row.household_id,
        'version', version.version,
        'state', version.state,
        'proposedByUserId', version.proposed_by_user_id,
        'proposedAt', version.proposed_at,
        'effectiveFrom', version.effective_from,
        'effectiveUntil', coalesce(version.effective_until,
          CASE WHEN version.state = 'active' THEN blocked_at ELSE NULL END),
        'terminalAt', version.terminal_at,
        'participants', (
          SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'membershipId', participant.membership_id,
            'applicationUserId', participant.application_user_id,
            'weightBasisPoints', participant.weight_basis_points,
            'consent', participant.consent,
            'decidedAt', participant.decided_at
          ) ORDER BY participant.application_user_id)
          FROM public.household_agreement_participant AS participant
          WHERE participant.version_id = version.id
        )
      ) ORDER BY version.version DESC)
      FROM public.household_agreement_version AS version
      WHERE version.agreement_id = agreement_row.id
    ), '[]'::jsonb)
  );
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.list_my_household_agreements(uuid) FROM PUBLIC;
