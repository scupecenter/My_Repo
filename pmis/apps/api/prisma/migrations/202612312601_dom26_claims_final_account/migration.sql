-- 202612312601_dom26_claims_final_account (DOM-26): claims, extension of
-- time, delay recovery and final account become usable, not only enabled.
-- The construction pack tables and save door already exist (9927); this
-- adds the deadline-notice register with a daily tick (14/7/1 days before
-- notice, response and final-account dates, job_registry row), owner and
-- document references on every record kind, approved EOT creating a time
-- amendment that moves the contract end date, approved claim creating a
-- value amendment, a handover-checklist gate before final-account submit,
-- and claims shown in contract totals. Settings
-- construction.claims_final_account OFF by default; the pack gate
-- (construction.pack, off by default) still binds every door.
-- Mirror: apps/api/prisma/migrations/202612312601_dom26_claims_final_account/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

ALTER TABLE public.construction_claims
  ADD COLUMN IF NOT EXISTS owner_id uuid,
  ADD COLUMN IF NOT EXISTS document_refs jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.construction_eot_notices
  ADD COLUMN IF NOT EXISTS owner_id uuid,
  ADD COLUMN IF NOT EXISTS document_refs jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.construction_delay_recovery
  ADD COLUMN IF NOT EXISTS document_refs jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.construction_hse_events
  ADD COLUMN IF NOT EXISTS document_refs jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.construction_final_accounts
  ADD COLUMN IF NOT EXISTS owner_id uuid,
  ADD COLUMN IF NOT EXISTS document_refs jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.construction_deadline_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN
    ('eot_notice','eot_response','claim_notice','final_account')),
  record_id uuid NOT NULL, contract_ref text, owner_id uuid,
  deadline_date date NOT NULL,
  offset_days int NOT NULL CHECK (offset_days IN (14,7,1)),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sent','acknowledged')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, record_id, offset_days, deadline_date));
CREATE INDEX IF NOT EXISTS construction_deadline_notices_due
  ON public.construction_deadline_notices (status, deadline_date);

CREATE TABLE IF NOT EXISTS public.construction_amendment_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind text NOT NULL CHECK (source_kind IN ('eot_notice','claim')),
  source_id uuid NOT NULL, contract_ref text,
  amendment_kind text NOT NULL CHECK (amendment_kind IN ('time','value')),
  days int, amount numeric(18,2), new_end_date date,
  amendment_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_kind, source_id));

DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
      ('construction_deadlines','Construction claim deadlines',
       'مواعيد المطالبات الإنشائية','daily')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.construction_deadline_tick()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: construction pack gate (view grant + pack enabled);
  -- daily tick queues one owner notice at 14, 7 and 1 days before each
  -- notice, response and final-account deadline; idempotent by unique key.
DECLARE v_new int := 0; v_n int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.construction_pack_gate();
  INSERT INTO public.construction_deadline_notices
    (kind, record_id, contract_ref, owner_id, deadline_date, offset_days)
  SELECT 'eot_notice', e.id, e.contract_ref, e.owner_id, e.notice_deadline,
         (e.notice_deadline - current_date)
    FROM public.construction_eot_notices e
   WHERE e.removed_at IS NULL AND e.notice_date IS NULL
     AND e.status IN ('draft','notified')
     AND (e.notice_deadline - current_date) IN (14,7,1)
  ON CONFLICT (kind, record_id, offset_days, deadline_date) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_new := v_new + v_n;
  INSERT INTO public.construction_deadline_notices
    (kind, record_id, contract_ref, owner_id, deadline_date, offset_days)
  SELECT 'eot_response', e.id, e.contract_ref, e.owner_id, e.response_deadline,
         (e.response_deadline - current_date)
    FROM public.construction_eot_notices e
   WHERE e.removed_at IS NULL AND e.response_deadline IS NOT NULL
     AND e.status IN ('notified','particulars_submitted','under_review')
     AND (e.response_deadline - current_date) IN (14,7,1)
  ON CONFLICT (kind, record_id, offset_days, deadline_date) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_new := v_new + v_n;
  INSERT INTO public.construction_deadline_notices
    (kind, record_id, contract_ref, owner_id, deadline_date, offset_days)
  SELECT 'claim_notice', c.id, c.contract_ref, c.owner_id, c.notice_deadline,
         (c.notice_deadline - current_date)
    FROM public.construction_claims c
   WHERE c.removed_at IS NULL AND c.notice_date IS NULL
     AND c.notice_deadline IS NOT NULL
     AND c.status IN ('draft','notified')
     AND (c.notice_deadline - current_date) IN (14,7,1)
  ON CONFLICT (kind, record_id, offset_days, deadline_date) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_new := v_new + v_n;
  INSERT INTO public.construction_deadline_notices
    (kind, record_id, contract_ref, owner_id, deadline_date, offset_days)
  SELECT 'final_account', f.id, f.contract_ref, f.owner_id, f.final_account_due,
         (f.final_account_due - current_date)
    FROM public.construction_final_accounts f
   WHERE f.removed_at IS NULL AND f.final_account_due IS NOT NULL
     AND f.status IN ('draft','submitted','under_review')
     AND (f.final_account_due - current_date) IN (14,7,1)
  ON CONFLICT (kind, record_id, offset_days, deadline_date) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_new := v_new + v_n;
  RETURN jsonb_build_object('queued_new', v_new,
    'queued_total', (SELECT count(*) FROM public.construction_deadline_notices
                      WHERE status = 'queued'));
END $$;

CREATE OR REPLACE FUNCTION public.construction_eot_approve(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: construction pack gate + admin.settings + reason; an
  -- approved EOT creates a time amendment and moves the contract end date.
DECLARE v_eot public.construction_eot_notices%ROWTYPE;
        v_contract public.pmo_contracts%ROWTYPE;
        v_days int; v_new_end date; v_amend uuid; v_no int;
BEGIN
  PERFORM public.construction_pack_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_eot FROM public.construction_eot_notices
   WHERE id = (p ->> 'id')::uuid AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'eot notice not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.construction_amendment_links
              WHERE source_kind = 'eot_notice' AND source_id = v_eot.id) THEN
    RAISE EXCEPTION 'eot already approved into an amendment'
      USING ERRCODE = 'check_violation';
  END IF;
  v_days := coalesce(nullif(p ->> 'days_granted','')::int,
                     v_eot.days_granted, v_eot.days_requested, 0);
  SELECT * INTO v_contract FROM public.pmo_contracts
   WHERE contract_ref = v_eot.contract_ref FOR UPDATE;
  v_new_end := coalesce(nullif(p ->> 'revised_completion_date','')::date,
                        v_eot.revised_completion_date,
                        CASE WHEN v_contract.end_date IS NULL THEN NULL
                             ELSE v_contract.end_date + v_days END);
  IF v_contract.id IS NOT NULL THEN
    v_no := coalesce(v_contract.current_amendment_no, 0) + 1;
    INSERT INTO public.pmo_contract_amendments
      (contract_id, amendment_no, amendment_type, title, value_delta,
       new_end_date, effective_date, reason, created_by, updated_by)
    VALUES (v_contract.id, v_no, 'time',
      'EOT ' || v_eot.code || ': ' || v_eot.title_en, 0, v_new_end,
      current_date, p_reason, public.app_actor(), public.app_actor())
    RETURNING id INTO v_amend;
    UPDATE public.pmo_contracts
       SET end_date = coalesce(v_new_end, end_date),
           current_amendment_no = v_no, updated_at = now()
     WHERE id = v_contract.id;
  END IF;
  UPDATE public.construction_eot_notices
     SET status = CASE WHEN v_days >= v_eot.days_requested
                       THEN 'granted' ELSE 'partly_granted' END,
         days_granted = v_days, revised_completion_date = v_new_end,
         version = version + 1, updated_at = now()
   WHERE id = v_eot.id;
  INSERT INTO public.construction_amendment_links
    (source_kind, source_id, contract_ref, amendment_kind, days,
     new_end_date, amendment_id)
  VALUES ('eot_notice', v_eot.id, v_eot.contract_ref, 'time', v_days,
          v_new_end, v_amend);
  RETURN jsonb_build_object('id', v_eot.id, 'days_granted', v_days,
    'new_end_date', v_new_end, 'amendment_id', v_amend,
    'contract_ref', v_eot.contract_ref);
END $$;

CREATE OR REPLACE FUNCTION public.construction_claim_approve(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: construction pack gate + admin.settings + reason; an
  -- approved claim creates a value amendment on the contract.
DECLARE v_claim public.construction_claims%ROWTYPE;
        v_contract public.pmo_contracts%ROWTYPE;
        v_amount numeric(18,2); v_amend uuid; v_no int;
BEGIN
  PERFORM public.construction_pack_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_claim FROM public.construction_claims
   WHERE id = (p ->> 'id')::uuid AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'claim not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.construction_amendment_links
              WHERE source_kind = 'claim' AND source_id = v_claim.id) THEN
    RAISE EXCEPTION 'claim already approved into an amendment'
      USING ERRCODE = 'check_violation';
  END IF;
  v_amount := coalesce(nullif(p ->> 'amount_awarded','')::numeric,
                       v_claim.amount_awarded, v_claim.amount, 0);
  SELECT * INTO v_contract FROM public.pmo_contracts
   WHERE contract_ref = v_claim.contract_ref FOR UPDATE;
  IF v_contract.id IS NOT NULL THEN
    v_no := coalesce(v_contract.current_amendment_no, 0) + 1;
    INSERT INTO public.pmo_contract_amendments
      (contract_id, amendment_no, amendment_type, title, value_delta,
       new_end_date, effective_date, reason, created_by, updated_by)
    VALUES (v_contract.id, v_no, 'value',
      'Claim ' || v_claim.code || ': ' || v_claim.title_en, v_amount,
      NULL, current_date, p_reason, public.app_actor(), public.app_actor())
    RETURNING id INTO v_amend;
    UPDATE public.pmo_contracts
       SET contract_value = coalesce(contract_value, 0) + v_amount,
           current_amendment_no = v_no, updated_at = now()
     WHERE id = v_contract.id;
  END IF;
  UPDATE public.construction_claims
     SET status = 'approved', amount_awarded = v_amount,
         version = version + 1, updated_at = now()
   WHERE id = v_claim.id;
  INSERT INTO public.construction_amendment_links
    (source_kind, source_id, contract_ref, amendment_kind, amount, amendment_id)
  VALUES ('claim', v_claim.id, v_claim.contract_ref, 'value', v_amount, v_amend);
  RETURN jsonb_build_object('id', v_claim.id, 'amount_awarded', v_amount,
    'amendment_id', v_amend, 'contract_ref', v_claim.contract_ref);
END $$;

CREATE OR REPLACE FUNCTION public.construction_final_account_submit(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: construction pack gate + admin.settings + reason; the
  -- handover checklist must be complete before the final account submits
  -- while require_handover_checklist is on in the pack settings.
DECLARE v_fa public.construction_final_accounts%ROWTYPE;
        v_check jsonb; v_missing text[];
BEGIN
  PERFORM public.construction_pack_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_fa FROM public.construction_final_accounts
   WHERE id = (p ->> 'id')::uuid AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'final account not found' USING ERRCODE = 'no_data_found';
  END IF;
  v_check := coalesce(p -> 'handover_checklist', v_fa.handover_checklist, '{}'::jsonb);
  IF coalesce((public.construction_pack_settings()
                 ->> 'require_handover_checklist')::boolean, true) THEN
    SELECT coalesce(array_agg(k), '{}') INTO v_missing
      FROM unnest(ARRAY['handover_certificate','as_built_drawings',
                        'om_manuals','snag_list_closed','warranty_terms']) k
     WHERE coalesce((v_check ->> k)::boolean, false) IS NOT TRUE;
    IF array_length(v_missing, 1) IS NOT NULL THEN
      RAISE EXCEPTION 'handover checklist incomplete: %',
        array_to_string(v_missing, ', ') USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  UPDATE public.construction_final_accounts
     SET status = 'submitted', handover_checklist = v_check,
         version = version + 1, updated_at = now()
   WHERE id = v_fa.id;
  RETURN jsonb_build_object('id', v_fa.id, 'status', 'submitted',
    'balance_due', v_fa.original_value + v_fa.variations_value
      + v_fa.claims_value - v_fa.deductions + v_fa.retention_released
      - v_fa.previously_paid);
END $$;

CREATE OR REPLACE FUNCTION public.construction_claims_final_account_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: pack view grant; while the pack is off this answers
  -- enabled=false with empty lists and no record data. Lists are filtered
  -- by construction_pack_scope_visible; contract totals include claims.
DECLARE v_enabled boolean := coalesce(
  (public.construction_pack_settings() ->> 'enabled')::boolean, false);
BEGIN
  IF NOT v_enabled THEN
    RETURN jsonb_build_object('enabled', false, 'claims', '[]'::jsonb,
      'eot_notices', '[]'::jsonb, 'delay_recovery', '[]'::jsonb,
      'hse_events', '[]'::jsonb, 'final_accounts', '[]'::jsonb,
      'notices', '[]'::jsonb, 'contract_totals', '[]'::jsonb);
  END IF;
  PERFORM public.construction_pack_gate();
  RETURN jsonb_build_object(
    'enabled', true,
    'claims', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.notice_deadline NULLS LAST)
      FROM public.construction_claims x WHERE x.removed_at IS NULL
        AND public.construction_pack_scope_visible(x.contract_ref, x.project_ref, NULL)), '[]'::jsonb),
    'eot_notices', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.notice_deadline)
      FROM public.construction_eot_notices x WHERE x.removed_at IS NULL
        AND public.construction_pack_scope_visible(x.contract_ref, x.project_ref, NULL)), '[]'::jsonb),
    'delay_recovery', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.due_date NULLS LAST)
      FROM public.construction_delay_recovery x WHERE x.removed_at IS NULL
        AND public.construction_pack_scope_visible(x.contract_ref, x.project_ref, NULL)), '[]'::jsonb),
    'hse_events', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.occurred_at DESC)
      FROM public.construction_hse_events x WHERE x.removed_at IS NULL
        AND public.construction_pack_scope_visible(NULL, x.project_ref, x.site_ref)), '[]'::jsonb),
    'final_accounts', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.final_account_due NULLS LAST)
      FROM public.construction_final_accounts x WHERE x.removed_at IS NULL
        AND public.construction_pack_scope_visible(x.contract_ref, x.project_ref, NULL)), '[]'::jsonb),
    'notices', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.deadline_date)
      FROM public.construction_deadline_notices x WHERE x.status = 'queued'), '[]'::jsonb),
    'contract_totals', coalesce((SELECT jsonb_agg(y) FROM (
      SELECT c.contract_ref,
             count(*) FILTER (WHERE c.status IN ('approved','partly_approved','settled')) AS claims_approved,
             coalesce(sum(c.amount) FILTER (WHERE c.status NOT IN ('rejected','withdrawn')), 0) AS claims_amount,
             coalesce(sum(c.amount_awarded), 0) AS claims_awarded,
             coalesce(sum(c.days_awarded), 0) AS days_awarded
        FROM public.construction_claims c
       WHERE c.removed_at IS NULL AND c.contract_ref IS NOT NULL
         AND public.construction_pack_scope_visible(c.contract_ref, c.project_ref, NULL)
       GROUP BY c.contract_ref) y), '[]'::jsonb));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['construction_deadline_notices','construction_amendment_links'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('construction.claims_final_account','contract_lifecycle','object',
   '{"enabled":false,"notice_offsets_days":[14,7,1],"require_handover_checklist":true}'::jsonb,
   NULL,'/settings/contract-lifecycle/construction',
   'Claims and final account tab: deadline notices at 14, 7 and 1 days, approved EOT and claim amendments, handover checklist gate.',
   '202612312601 DOM-26',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"contract-lifecycle/construction","label_en":"Claims and final account","label_ar":"المطالبات والحساب الختامي","order":61}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/contract-lifecycle","en":"Contract lifecycle","ar":"دورة حياة العقود"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['construction_deadline_tick()','construction_eot_approve(jsonb,text)','construction_claim_approve(jsonb,text)','construction_final_account_submit(jsonb,text)','construction_claims_final_account_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
