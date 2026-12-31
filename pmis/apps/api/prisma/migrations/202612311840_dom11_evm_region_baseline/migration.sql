-- 202612311840_dom11_evm_region_baseline (DOM-11): SPI/CPI respect region
-- and approved baseline; daily EVM writes real PV/AC, never 0/0.
-- Control accounts gain site_id/region_id/baseline_version_id, backfilled
-- from the WBS node / 9921 control account carrying the same code.
-- Mirror: db/sql byte-identical. RESET: settings KEEP.
SELECT set_config('app.region_ids', '*', true);
ALTER TABLE public.pmo_evm_control_accounts
  ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES public.sites(id),
  ADD COLUMN IF NOT EXISTS region_id integer,
  ADD COLUMN IF NOT EXISTS baseline_version_id uuid REFERENCES public.baseline_versions(id);
CREATE INDEX IF NOT EXISTS pmo_evm_control_accounts_region_idx
  ON public.pmo_evm_control_accounts (region_id) WHERE removed_at IS NULL;
UPDATE public.pmo_evm_control_accounts a SET
  site_id = coalesce(a.site_id, w.site_id, c.site_id),
  region_id = coalesce(a.region_id, s.region_id)
FROM (SELECT 1) one
LEFT JOIN LATERAL (SELECT n.site_id FROM public.pmo_wbs_nodes n
  WHERE n.removed_at IS NULL AND (n.code = a.wbs_code OR n.control_account_code = a.code)
  ORDER BY n.created_at LIMIT 1) w ON true
LEFT JOIN LATERAL (SELECT ca.site_id FROM public.pmo_control_accounts ca
  WHERE ca.removed_at IS NULL AND ca.code = a.code ORDER BY ca.created_at LIMIT 1) c ON true
LEFT JOIN public.sites s ON s.id = coalesce(a.site_id, w.site_id, c.site_id)
WHERE a.site_id IS NULL OR a.region_id IS NULL;

-- Resolved region/site/baseline for one account (stored values win, then
-- the WBS node, then the 9921 control account with the same code).
CREATE OR REPLACE FUNCTION public.pmo_evm_account_scope(p_account_id uuid)
RETURNS TABLE(site_id uuid, region_id integer, baseline_ok boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(a.site_id, w.site_id, c.site_id),
         coalesce(a.region_id, s.region_id),
         (EXISTS (SELECT 1 FROM public.baseline_versions bv
                   WHERE bv.id = a.baseline_version_id AND bv.status = 'approved')
          OR EXISTS (SELECT 1 FROM public.baseline_entries be
                       JOIN public.baseline_versions bv2 ON bv2.id = be.version_id AND bv2.status = 'approved'
                      WHERE be.site_id = coalesce(a.site_id, w.site_id, c.site_id)))
  FROM public.pmo_evm_control_accounts a
  LEFT JOIN LATERAL (SELECT n.site_id FROM public.pmo_wbs_nodes n
    WHERE n.removed_at IS NULL AND (n.code = a.wbs_code OR n.control_account_code = a.code)
    ORDER BY n.created_at LIMIT 1) w ON true
  LEFT JOIN LATERAL (SELECT ca.site_id FROM public.pmo_control_accounts ca
    WHERE ca.removed_at IS NULL AND ca.code = a.code ORDER BY ca.created_at LIMIT 1) c ON true
  LEFT JOIN public.sites s ON s.id = coalesce(a.site_id, w.site_id, c.site_id)
  WHERE a.id = p_account_id
$$;

-- Portfolio SPI/CPI inside the caller's regions only (NULL = every
-- region), approved-baseline accounts only, latest period by period
-- date. Coverage and the exclusion reason ride along.
CREATE OR REPLACE FUNCTION public.pmo_evm_portfolio_spi(p_regions int[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev numeric; pv numeric; ac numeric; covered int; total int; no_base int; reason text;
BEGIN
  IF to_regclass('public.pmo_evm_periods') IS NULL THEN
    RETURN jsonb_build_object('spi', NULL, 'cpi', NULL, 'ev', 0, 'pv', 0, 'ac', 0,
      'coverage_pct', NULL, 'covered_accounts', 0, 'total_accounts', 0,
      'excluded_no_baseline', 0, 'reason', 'evm_not_installed');
  END IF;
  WITH scoped AS (
    SELECT a.id, sc.baseline_ok
    FROM public.pmo_evm_control_accounts a
    CROSS JOIN LATERAL public.pmo_evm_account_scope(a.id) sc
    WHERE a.removed_at IS NULL AND a.status = 'open'
      AND (p_regions IS NULL OR sc.region_id = ANY (p_regions))
  ), latest AS (
    SELECT DISTINCT ON (p.control_account_id) p.*
    FROM public.pmo_evm_periods p JOIN scoped s ON s.id = p.control_account_id AND s.baseline_ok
    WHERE p.removed_at IS NULL
    ORDER BY p.control_account_id,
      CASE WHEN p.period_label ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN p.period_label::date
           ELSE p.created_at::date END DESC, p.created_at DESC
  )
  SELECT coalesce(sum(l.earned_value), 0), coalesce(sum(l.planned_value), 0),
         coalesce(sum(l.actual_cost), 0), count(l.id),
         (SELECT count(*) FROM scoped), (SELECT count(*) FROM scoped WHERE NOT baseline_ok)
  INTO ev, pv, ac, covered, total, no_base FROM latest l;
  reason := CASE WHEN pv > 0 THEN NULL
                 WHEN total = 0 THEN 'no_control_accounts_in_region'
                 WHEN no_base = total THEN 'no_approved_baseline_in_region'
                 ELSE 'no_planned_value_in_region' END;
  RETURN jsonb_build_object(
    'spi', CASE WHEN pv > 0 THEN round(ev / pv, 4) END,
    'cpi', CASE WHEN ac > 0 THEN round(ev / ac, 4) END,
    'ev', ev, 'pv', pv, 'ac', ac,
    'coverage_pct', CASE WHEN total > 0 THEN round(100.0 * covered / total, 2) END,
    'covered_accounts', covered, 'total_accounts', total,
    'excluded_no_baseline', no_base, 'reason', reason);
END $$;

-- PV/AC for one daily report: PV from the approved baseline schedule
-- (WBS planned window, else the share of approved baseline milestones
-- due by the report date) times BAC; AC from timesheet labour for the
-- site. ok=false (write nothing) without an approved baseline, without
-- a baseline schedule, or when labour cost is unknown.
CREATE OR REPLACE FUNCTION public.pmo_evm_daily_values(p_account_id uuid, p_site_id uuid, p_report_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.pmo_evm_control_accounts; sc record; node record; lab jsonb; pv numeric; due int; tot int;
BEGIN
  SELECT * INTO a FROM public.pmo_evm_control_accounts WHERE id = p_account_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'account_not_found'); END IF;
  SELECT * INTO sc FROM public.pmo_evm_account_scope(p_account_id);
  IF NOT coalesce(sc.baseline_ok, false) AND p_site_id IS NOT NULL THEN
    sc.baseline_ok := EXISTS (SELECT 1 FROM public.baseline_entries be
      JOIN public.baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
      WHERE be.site_id = p_site_id);
  END IF;
  IF NOT coalesce(sc.baseline_ok, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_approved_baseline');
  END IF;
  SELECT n.planned_start, n.planned_finish INTO node FROM public.pmo_wbs_nodes n
   WHERE n.removed_at IS NULL AND (n.code = a.wbs_code OR n.control_account_code = a.code)
     AND (coalesce(p_site_id, sc.site_id) IS NULL OR n.site_id = coalesce(p_site_id, sc.site_id))
   ORDER BY n.created_at LIMIT 1;
  IF node.planned_start IS NOT NULL AND node.planned_finish IS NOT NULL
     AND node.planned_finish > node.planned_start THEN
    pv := round(a.budget_at_completion *
      least(1, greatest(0, (p_report_date - node.planned_start)::numeric
                            / (node.planned_finish - node.planned_start))), 2);
  ELSE
    SELECT count(*) FILTER (WHERE be.baseline_date <= p_report_date), count(*)
    INTO due, tot FROM public.baseline_entries be
      JOIN public.baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
     WHERE be.site_id = coalesce(p_site_id, sc.site_id) AND be.baseline_date IS NOT NULL;
    IF coalesce(tot, 0) = 0 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'no_baseline_schedule');
    END IF;
    pv := round(a.budget_at_completion * due::numeric / tot, 2);
  END IF;
  lab := public.pmo_labour_actual(coalesce(p_site_id, sc.site_id), a.currency, p_report_date);
  IF lab -> 'cost' = 'null'::jsonb OR NOT coalesce((lab ->> 'complete')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'actual_cost_unknown', 'planned_value', pv);
  END IF;
  RETURN jsonb_build_object('ok', true, 'planned_value', pv,
    'actual_cost', coalesce((lab ->> 'cost')::numeric, 0));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_evm_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.pmo_evm_settings();
BEGIN
  PERFORM public.pmo_evm_gate();
  RETURN jsonb_build_object('settings', st,
    'control_accounts', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'code', a.code, 'name_en', a.name_en, 'name_ar', a.name_ar, 'scope_ref', a.scope_ref,
        'wbs_code', a.wbs_code, 'site_id', a.site_id, 'region_id', a.region_id, 'baseline_version_id', a.baseline_version_id, 'obs_code', a.obs_code, 'cbs_code', a.cbs_code, 'cam_id', a.cam_id,
        'budget_at_completion', a.budget_at_completion, 'currency', a.currency,
        'earned_value_method', a.earned_value_method, 'status', a.status, 'version', a.version,
        'periods', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'id', p.id, 'period_label', p.period_label, 'variance_narrative', p.variance_narrative,
            'corrective_action', p.corrective_action, 'version', p.version,
            'analysis', public.pmo_evm_analysis(a.budget_at_completion, p.planned_value, p.earned_value,
                          p.actual_cost, st ->> 'eac_method', p.bottom_up_etc),
            'variance_breach',
              abs(CASE WHEN p.earned_value > 0 THEN (p.earned_value - p.actual_cost) / p.earned_value * 100 ELSE 0 END)
                > coalesce((st ->> 'variance_threshold_pct')::numeric, 10)
              OR abs(CASE WHEN p.planned_value > 0 THEN (p.earned_value - p.planned_value) / p.planned_value * 100 ELSE 0 END)
                > coalesce((st ->> 'variance_threshold_pct')::numeric, 10))
            ORDER BY p.period_label)
          FROM public.pmo_evm_periods p WHERE p.control_account_id = a.id AND p.removed_at IS NULL), '[]'::jsonb))
        ORDER BY a.code)
      FROM public.pmo_evm_control_accounts a WHERE a.removed_at IS NULL), '[]'::jsonb));
END $$;


CREATE OR REPLACE FUNCTION public.pmo_evm_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.pmo_evm_settings(); nid uuid; ver int; acct uuid;
BEGIN
  PERFORM public.pmo_evm_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind = 'control_account' THEN
    INSERT INTO public.pmo_evm_control_accounts (code, name_en, name_ar, scope_ref, wbs_code, obs_code, cbs_code,
        cam_id, budget_at_completion, currency, earned_value_method, status, site_id, region_id, baseline_version_id, created_by, updated_by)
    VALUES (p_body ->> 'code', p_body ->> 'name_en', nullif(p_body ->> 'name_ar', ''), nullif(p_body ->> 'scope_ref', ''),
        nullif(p_body ->> 'wbs_code', ''), nullif(p_body ->> 'obs_code', ''), nullif(p_body ->> 'cbs_code', ''),
        nullif(p_body ->> 'cam_id', '')::uuid, coalesce((p_body ->> 'budget_at_completion')::numeric, 0),
        coalesce(p_body ->> 'currency', 'USD'), coalesce(p_body ->> 'earned_value_method', 'percent_complete'),
        coalesce(p_body ->> 'status', 'open'), nullif(p_body ->> 'site_id', '')::uuid,
        coalesce(nullif(p_body ->> 'region_id', '')::int, (SELECT s.region_id FROM public.sites s WHERE s.id = nullif(p_body ->> 'site_id', '')::uuid)),
        nullif(p_body ->> 'baseline_version_id', '')::uuid, actor, actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET
        name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, scope_ref = EXCLUDED.scope_ref,
        wbs_code = EXCLUDED.wbs_code, obs_code = EXCLUDED.obs_code, cbs_code = EXCLUDED.cbs_code,
        cam_id = EXCLUDED.cam_id, budget_at_completion = EXCLUDED.budget_at_completion,
        currency = EXCLUDED.currency, earned_value_method = EXCLUDED.earned_value_method, status = EXCLUDED.status,
        site_id = EXCLUDED.site_id, region_id = EXCLUDED.region_id, baseline_version_id = EXCLUDED.baseline_version_id,
        version = public.pmo_evm_control_accounts.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'period' THEN
    SELECT id INTO acct FROM public.pmo_evm_control_accounts
     WHERE code = p_body ->> 'control_account_code' AND removed_at IS NULL;
    IF acct IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
    -- A variance beyond the threshold needs its narrative and corrective action when the setting requires it.
    IF coalesce((st ->> 'require_variance_narrative')::boolean, true)
       AND (abs(CASE WHEN coalesce((p_body ->> 'earned_value')::numeric, 0) > 0
                     THEN ((p_body ->> 'earned_value')::numeric - coalesce((p_body ->> 'actual_cost')::numeric, 0))
                          / (p_body ->> 'earned_value')::numeric * 100 ELSE 0 END)
              > coalesce((st ->> 'variance_threshold_pct')::numeric, 10)
            OR abs(CASE WHEN coalesce((p_body ->> 'planned_value')::numeric, 0) > 0
                     THEN ((p_body ->> 'earned_value')::numeric - (p_body ->> 'planned_value')::numeric)
                          / (p_body ->> 'planned_value')::numeric * 100 ELSE 0 END)
              > coalesce((st ->> 'variance_threshold_pct')::numeric, 10))
       AND (char_length(btrim(coalesce(p_body ->> 'variance_narrative', ''))) = 0
            OR char_length(btrim(coalesce(p_body ->> 'corrective_action', ''))) = 0) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/variance_narrative', 'required',
          'A variance beyond the threshold needs a variance narrative and a corrective action.')));
    END IF;
    INSERT INTO public.pmo_evm_periods (control_account_id, period_label, planned_value, earned_value, actual_cost,
        bottom_up_etc, variance_narrative, corrective_action, reported_by)
    VALUES (acct, p_body ->> 'period_label', coalesce((p_body ->> 'planned_value')::numeric, 0),
        coalesce((p_body ->> 'earned_value')::numeric, 0), coalesce((p_body ->> 'actual_cost')::numeric, 0),
        nullif(p_body ->> 'bottom_up_etc', '')::numeric,
        nullif(btrim(coalesce(p_body ->> 'variance_narrative', '')), ''),
        nullif(btrim(coalesce(p_body ->> 'corrective_action', '')), ''), actor)
    ON CONFLICT (control_account_id, period_label) WHERE removed_at IS NULL DO UPDATE SET
        planned_value = EXCLUDED.planned_value, earned_value = EXCLUDED.earned_value,
        actual_cost = EXCLUDED.actual_cost, bottom_up_etc = EXCLUDED.bottom_up_etc,
        variance_narrative = EXCLUDED.variance_narrative, corrective_action = EXCLUDED.corrective_action,
        reported_by = actor, version = public.pmo_evm_periods.version + 1, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid', 'control_account or period.')));
  END IF;
  PERFORM public.log_audit_write('pmo_evm_' || p_kind || '_save', 'pmo_evm', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'version', ver);
END $$;


CREATE OR REPLACE FUNCTION public.register_effect_apply(p_subject jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  src public.register_records; effect text := p_subject ->> 'effect';
  target_id uuid; acct public.pmo_evm_control_accounts; ev numeric;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = nullif(p_subject ->> 'record_id', '')::uuid;
  IF NOT FOUND OR src.state <> 'approved' OR NOT src.is_current
     OR public.register_effect_code(src.register_key, src.data) IS DISTINCT FROM effect THEN
    RETURN jsonb_build_object('status', 'skipped', 'effect', effect);
  END IF;

  IF effect = 'tenders_contract' AND to_regclass('public.pmo_contracts') IS NOT NULL THEN
    INSERT INTO public.pmo_contracts (contract_ref, title_en, contractor_record_id, contract_value, award_date, state, created_by, updated_by)
    VALUES ('TND-' || coalesce(nullif(btrim(src.data ->> 'tender_no'), ''), left(src.entity_id::text, 8)),
            coalesce(nullif(btrim(src.data ->> 'title'), ''), 'Tender ' || coalesce(src.data ->> 'tender_no', '')),
            CASE WHEN coalesce(src.data ->> 'awarded_contractor_record_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 THEN (src.data ->> 'awarded_contractor_record_id')::uuid END,
            CASE WHEN coalesce(src.data ->> 'award_value', '') ~ '^[0-9]+(\.[0-9]+)?$'
                 THEN (src.data ->> 'award_value')::numeric ELSE 0 END,
            CASE WHEN coalesce(src.data ->> 'award_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                 THEN (src.data ->> 'award_date')::date END,
            'draft', src.created_by, src.created_by)
    ON CONFLICT (contract_ref) DO NOTHING
    RETURNING id INTO target_id;

  ELSIF effect = 'acceptance_snag' THEN
    IF coalesce(src.data ->> 'snag_record_id', '') = ''
       AND NOT EXISTS (SELECT 1 FROM public.register_records q
                        WHERE q.register_key = 'quality' AND q.record_type = 'snag'
                          AND q.data ->> 'source_entity_id' = src.entity_id::text
                          AND q.state <> 'voided') THEN
      INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'quality', 'snag', src.site_id, src.region_id, src.is_global, true, 'entry', NULL,
              jsonb_build_object('code', 'SNAG-' || coalesce(nullif(btrim(src.data ->> 'test_no'), ''), left(src.entity_id::text, 8)),
                                 'name', 'Snag from failed acceptance test ' || coalesce(src.data ->> 'test_no', ''),
                                 'source_register', 'acceptance_tests',
                                 'source_entity_id', src.entity_id::text,
                                 'contractor_record_id', src.data -> 'contractor_record_id'),
              'automation')
      RETURNING id INTO target_id;
    END IF;

  ELSIF effect = 'warranty_cwo' THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_records c
                    WHERE c.register_key = 'corrective_work_orders'
                      AND c.data ->> 'source_entity_id' = src.entity_id::text
                      AND c.data ->> 'source_claim_ref' IS NOT DISTINCT FROM src.data ->> 'claim_ref'
                      AND c.state <> 'voided') THEN
      INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'corrective_work_orders', src.site_id, src.region_id, src.is_global, true, 'entry', NULL,
              jsonb_build_object('wo_no', 'CWO-W-' || left(src.entity_id::text, 8),
                                 'title', 'Warranty claim ' || coalesce(nullif(btrim(src.data ->> 'claim_ref'), ''), left(src.entity_id::text, 8)),
                                 'source', 'Defect', 'priority', 'Medium', 'status', 'Reported',
                                 'reported_date', CASE WHEN coalesce(src.data ->> 'claim_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                                                       THEN src.data ->> 'claim_date' ELSE to_char(current_date, 'YYYY-MM-DD') END,
                                 'contractor_record_id', src.data -> 'contractor_record_id',
                                 'source_register', 'warranty_dlp',
                                 'source_entity_id', src.entity_id::text,
                                 'source_claim_ref', src.data ->> 'claim_ref'),
              'automation')
      RETURNING id INTO target_id;
    END IF;

  ELSIF effect = 'daily_evm' AND to_regclass('public.pmo_evm_periods') IS NOT NULL
        AND coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings
                       WHERE key = 'pmo.evm.control_accounts'), false) THEN
    SELECT * INTO acct FROM public.pmo_evm_control_accounts
     WHERE removed_at IS NULL AND status = 'open'
       AND (code = btrim(src.data ->> 'task_code') OR wbs_code = btrim(src.data ->> 'task_code'))
     ORDER BY (code = btrim(src.data ->> 'task_code')) DESC LIMIT 1;
    IF FOUND AND coalesce(src.created_by, public.app_actor()) IS NOT NULL
       AND coalesce(src.data ->> 'report_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      -- DOM-11: PV from the approved baseline schedule at the report date
      -- and AC from timesheet labour; no approved baseline (or unknown
      -- labour cost) writes nothing instead of PV=0/AC=0.
      DECLARE vals jsonb := public.pmo_evm_daily_values(acct.id, src.site_id, (src.data ->> 'report_date')::date);
      BEGIN
        IF coalesce((vals ->> 'ok')::boolean, false) THEN
          ev := round(acct.budget_at_completion * least((src.data ->> 'actual_progress')::numeric, 100) / 100, 2);
          INSERT INTO public.pmo_evm_periods (control_account_id, period_label, planned_value, earned_value, actual_cost, reported_by)
          VALUES (acct.id, src.data ->> 'report_date', (vals ->> 'planned_value')::numeric, ev,
                  (vals ->> 'actual_cost')::numeric, coalesce(src.created_by, public.app_actor()))
          ON CONFLICT (control_account_id, period_label) WHERE removed_at IS NULL DO NOTHING
          RETURNING id INTO target_id;
        END IF;
      END;
    END IF;
  END IF;

  IF target_id IS NOT NULL THEN
    -- log_audit_write requires a signed-in actor: present on the inline
    -- drain inside the approver's transaction, absent when the daily job
    -- drains (via='job', no user), where it raised 'no signed-in actor'
    -- and rolled the whole drain back. Audit through the one door when
    -- an actor exists; in job context write the same row directly as
    -- this definer (pmis_definer holds INSERT on audit_log, 0045), with
    -- actor_id NULL -- the job, not a person, created the target -- and
    -- the fill trigger stamps via/job_name/module from the signed job
    -- context. Same action, entity, after and reason either way.
    IF public.app_actor() IS NOT NULL THEN
      PERFORM public.log_audit_write('register_effect_' || effect, 'register_record', src.entity_id::text,
        NULL, jsonb_build_object('effect', effect, 'target_id', target_id), 'post-approval register effect via Outbox');
    ELSE
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('register_effect_' || effect, 'register_record', src.entity_id::text,
              jsonb_build_object('effect', effect, 'target_id', target_id),
              'post-approval register effect via Outbox');
    END IF;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN target_id IS NULL THEN 'duplicate_or_skipped' ELSE 'created' END,
                            'effect', effect, 'target_id', target_id);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_evm_account_scope(uuid)','pmo_evm_portfolio_spi(int[])',
    'pmo_evm_daily_values(uuid,uuid,date)','pmo_evm_json()','pmo_evm_save(text,jsonb,text)',
    'register_effect_apply(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;

-- DOM-11 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_evm_account_scope','pmo_evm_daily_values','pmo_evm_json','pmo_evm_portfolio_spi','pmo_evm_save','register_effect_apply'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_evm_json','pmo_evm_save'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
