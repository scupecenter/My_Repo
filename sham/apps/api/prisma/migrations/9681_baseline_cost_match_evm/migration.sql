-- 9681_baseline_cost_match_evm (PMO bundle J-3, 3b, 2026-12-11): cost matching and the earned-value validity gate.
-- Mirror: db/sql/9681_baseline_cost_match_evm.sql (kept byte-identical).
--
-- WHAT. The baseline on main carries dates only, so the planned cost is stored here, per approved
-- version, site and currency (pmo_baseline_costs, set on the draft only — an approved version is
-- immutable). pmo_baseline_cost_match snapshots the actual cost against it: invoices from the
-- Invoices register (the rule of 0.15.594/0.15.673: latest version only, not Cancelled, by site;
-- amounts are read as the planned row's currency, the same single-currency treatment as the finance
-- budget) plus timesheet labour (pmo_labour_actual: approved weeks only while
-- pmo_baseline.require_approved_weeks is on, day on or before the cut-off, rate = the person's rate
-- else the default hourly rate; when hours exist but no rate exists anywhere the labour cost is
-- unknown, not zero, and the match records labour_cost_complete false). The match needs the version's
-- cut-off date — matching without a data date is refused — and links the financial period that
-- contains the cut-off (migration 9682; until it lands the link stays null by a guarded read, never
-- by a failed call). Earned value is NOT declared valid until an approved baseline and a matching
-- exist (decision q-3): pmo_evm_status returns 'unavailable' with reasons instead of a misleading
-- zero, and the progress source, planned value and CPI/EAC follow 0.15.594 (progress = the approved
-- share of the milestone-counting tasks; EV = planned x progress; PV = planned x the share of dated
-- milestones due by the cut-off; CPI = EV / AC; EAC = BAC / CPI). Note: pmo_labour_actual reads the
-- per-person rates table of migration 9684; the function body is only planned when first called, and
-- the bundle's migrations apply in order, so it is callable once the bundle has applied in full.
--
-- WHO. Writes: a System Admin only (pmo_baseline_scope, migration 9680). Reads: the caller's
-- regions of sites view. Every write carries a reason and is audited. Matches are snapshots: a
-- later re-match overwrites the row for the same version, site and currency.
-- Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_baseline_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.baseline_versions (id),
  site_id uuid NOT NULL,
  region_id integer NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  planned_cost numeric(18,2) NOT NULL CHECK (planned_cost >= 0),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id, site_id, currency)
);
CREATE TABLE public.pmo_baseline_cost_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.baseline_versions (id),
  site_id uuid NOT NULL,
  region_id integer NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  period_id uuid,
  planned_cost numeric(18,2) NOT NULL CHECK (planned_cost >= 0),
  actual_invoices numeric(18,2) NOT NULL DEFAULT 0 CHECK (actual_invoices >= 0),
  actual_labour numeric(18,2),
  labour_hours numeric(12,2) NOT NULL DEFAULT 0 CHECK (labour_hours >= 0),
  labour_cost_complete boolean NOT NULL DEFAULT true,
  actual_cost numeric(18,2),
  variance numeric(18,2),
  matched_at timestamptz NOT NULL DEFAULT now(),
  matched_by uuid,
  UNIQUE (version_id, site_id, currency)
);
CREATE INDEX pmo_baseline_cost_matches_site_idx ON public.pmo_baseline_cost_matches (site_id, currency);

ALTER TABLE public.pmo_baseline_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_baseline_costs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_baseline_costs FOR SELECT USING (public.app_region_check(region_id));
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_baseline_costs FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_baseline_cost_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_baseline_cost_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_baseline_cost_matches FOR SELECT USING (public.app_region_check(region_id));
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_baseline_cost_matches FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- Timesheet labour for one site, currency and data date, as JSON: hours, cost (null when hours
-- exist but no rate exists anywhere — unknown, never zero) and whether the cost is complete.
CREATE OR REPLACE FUNCTION public.pmo_labour_actual(p_site_id uuid, p_currency text, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_baseline_cfg(); hrs numeric; cost numeric; complete boolean; ws text;
BEGIN
  ws := public.time_cfg() ->> 'week_start';
  SELECT coalesce(sum(e.minutes), 0) / 60.0 INTO hrs
    FROM public.time_entries e JOIN public.task_instances t ON t.id = e.task_id
   WHERE t.site_id = p_site_id AND e.day <= p_as_of
     AND ((cfg ->> 'include_unbillable')::boolean OR e.billable)
     AND EXISTS (SELECT 1 FROM public.timesheet_weeks w
                  WHERE w.person_id = e.person_id AND w.week_start = public.time_week_of(e.day, ws)
                    AND (w.state = 'approved' OR (NOT (cfg ->> 'require_approved_weeks')::boolean AND w.state = 'submitted')));
  IF hrs = 0 THEN RETURN jsonb_build_object('hours', 0, 'cost', 0, 'complete', true); END IF;
  SELECT sum((e.minutes / 60.0) * coalesce(r.hourly_rate, (cfg ->> 'default_hourly_rate')::numeric)),
         bool_and(r.hourly_rate IS NOT NULL OR (cfg ->> 'default_hourly_rate')::numeric > 0)
    INTO cost, complete
    FROM public.time_entries e JOIN public.task_instances t ON t.id = e.task_id
    LEFT JOIN public.pmo_person_rates r ON r.person_id = e.person_id AND r.currency = p_currency
   WHERE t.site_id = p_site_id AND e.day <= p_as_of
     AND ((cfg ->> 'include_unbillable')::boolean OR e.billable)
     AND EXISTS (SELECT 1 FROM public.timesheet_weeks w
                  WHERE w.person_id = e.person_id AND w.week_start = public.time_week_of(e.day, ws)
                    AND (w.state = 'approved' OR (NOT (cfg ->> 'require_approved_weeks')::boolean AND w.state = 'submitted')));
  IF NOT coalesce(complete, false) THEN RETURN jsonb_build_object('hours', round(hrs, 2), 'cost', NULL, 'complete', false); END IF;
  RETURN jsonb_build_object('hours', round(hrs, 2), 'cost', round(coalesce(cost, 0), 2), 'complete', true);
END $$;

-- Set the planned cost of one site in one currency on a draft version (upsert; approved versions
-- are immutable, so their planned cost never moves after approval).
CREATE OR REPLACE FUNCTION public.baseline_cost_save(p_version_id uuid, p_site_id uuid, p_currency text, p_planned_cost numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.baseline_versions%ROWTYPE; s public.sites%ROWTYPE; cur text := upper(btrim(coalesce(p_currency, '')));
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status <> 'draft' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only a draft version takes planned costs.')); END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/currency', 'code', 'invalid', 'message', 'A three-letter currency code.'))));
  END IF;
  IF p_planned_cost IS NULL OR p_planned_cost < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/planned_cost', 'code', 'invalid', 'message', 'A planned cost of 0 or more.'))));
  END IF;
  INSERT INTO public.pmo_baseline_costs (version_id, site_id, region_id, currency, planned_cost, created_by)
  VALUES (p_version_id, p_site_id, s.region_id, cur, p_planned_cost, public.app_actor())
  ON CONFLICT (version_id, site_id, currency) DO UPDATE SET planned_cost = EXCLUDED.planned_cost, updated_at = now();
  PERFORM public.log_audit_write('baseline_cost_save', 'baseline_version', p_version_id::text, NULL,
    jsonb_build_object('site_id', p_site_id, 'currency', cur, 'planned_cost', p_planned_cost), btrim(p_reason), NULL, NULL);
  RETURN public.baseline_version_json(p_version_id);
END $$;

-- Match the actual costs of an approved version against its planned costs, one row per site and
-- currency. Matching needs the version's cut-off date (the data date: labour after it belongs to
-- the next version). A match is a snapshot: re-matching overwrites the row.
CREATE OR REPLACE FUNCTION public.pmo_baseline_cost_match(p_version_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.baseline_versions%ROWTYPE; cfg jsonb := public.pmo_baseline_cfg(); c record; inv numeric; lab jsonb;
  per uuid; actual numeric; vari numeric; n int := 0;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO v FROM public.baseline_versions WHERE id = p_version_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status <> 'approved' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only an approved version can be matched.')); END IF;
  IF v.cut_off_date IS NULL THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The version has no cut-off date, so there is no data date to match against.')); END IF;
  FOR c IN SELECT * FROM public.pmo_baseline_costs WHERE version_id = p_version_id LOOP
    SELECT coalesce(sum(CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric ELSE 0 END)
             FILTER (WHERE coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'), 0)
      INTO inv FROM public.register_records r
     WHERE r.register_key = 'invoices' AND r.site_id = c.site_id
       AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
    lab := public.pmo_labour_actual(c.site_id, c.currency, v.cut_off_date);
    per := NULL;
    IF to_regclass('public.pmo_financial_periods') IS NOT NULL THEN
      SELECT id INTO per FROM public.pmo_financial_periods
       WHERE currency = c.currency AND start_date <= v.cut_off_date AND end_date >= v.cut_off_date
       ORDER BY start_date DESC LIMIT 1;
    END IF;
    IF (lab ->> 'complete')::boolean THEN actual := round(inv + coalesce((lab ->> 'cost')::numeric, 0), 2); vari := round(c.planned_cost - actual, 2);
    ELSE actual := NULL; vari := NULL; END IF;
    INSERT INTO public.pmo_baseline_cost_matches (version_id, site_id, region_id, currency, period_id, planned_cost,
        actual_invoices, actual_labour, labour_hours, labour_cost_complete, actual_cost, variance, matched_by)
    VALUES (p_version_id, c.site_id, c.region_id, c.currency, per, c.planned_cost,
        round(inv, 2), (lab ->> 'cost')::numeric, (lab ->> 'hours')::numeric, (lab ->> 'complete')::boolean, actual, vari, public.app_actor())
    ON CONFLICT (version_id, site_id, currency) DO UPDATE SET period_id = EXCLUDED.period_id, planned_cost = EXCLUDED.planned_cost,
      actual_invoices = EXCLUDED.actual_invoices, actual_labour = EXCLUDED.actual_labour, labour_hours = EXCLUDED.labour_hours,
      labour_cost_complete = EXCLUDED.labour_cost_complete, actual_cost = EXCLUDED.actual_cost, variance = EXCLUDED.variance,
      matched_at = now(), matched_by = EXCLUDED.matched_by;
    n := n + 1;
  END LOOP;
  PERFORM public.log_audit_write('baseline_cost_match', 'baseline_version', p_version_id::text, NULL,
    jsonb_build_object('cut_off_date', v.cut_off_date, 'matched', n), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('version_id', p_version_id, 'cut_off_date', v.cut_off_date, 'matched', n);
END $$;

-- Earned value for one site. Valid only when an approved baseline and a cost matching exist
-- (decision q-3); otherwise 'unavailable' with reasons and every money field null — never a
-- misleading zero. Progress follows 0.15.594 (the approved share of the milestone-counting tasks).
CREATE OR REPLACE FUNCTION public.pmo_evm_status(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.sites%ROWTYPE; cfg jsonb := public.pmo_baseline_cfg(); v public.baseline_versions%ROWTYPE;
  today date := public.cal_today(); as_of date; reasons text[] := '{}'; warnings text[] := '{}'; curs jsonb := '[]'::jsonb;
  c record; m public.pmo_baseline_cost_matches%ROWTYPE; lab jsonb; tot bigint; done bigint; prog numeric; pv numeric; ev numeric;
  due_share numeric; n_dated int; n_due int; ac numeric; cpi numeric; spi numeric; eac numeric; vac numeric; all_valid boolean := true;
BEGIN
  regs := public.pmo_baseline_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site_id;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT bv.* INTO v FROM public.baseline_versions bv
   WHERE bv.status = 'approved' AND EXISTS (SELECT 1 FROM public.baseline_entries e WHERE e.version_id = bv.id AND e.site_id = p_site_id)
   ORDER BY bv.version DESC LIMIT 1;
  IF v.id IS NULL THEN
    RETURN jsonb_build_object('site_id', p_site_id, 'status', 'unavailable', 'reasons', jsonb_build_array('no_approved_baseline'),
      'warnings', '[]'::jsonb, 'baseline_version_id', NULL, 'cut_off_date', NULL, 'period_id', NULL, 'currency', NULL,
      'planned', NULL, 'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL,
      'progress_pct', NULL, 'as_of', today, 'currencies', '[]'::jsonb);
  END IF;
  as_of := coalesce(v.cut_off_date, today);
  IF v.cut_off_date IS NULL THEN reasons := reasons || 'no_cut_off'; all_valid := false; END IF;
  SELECT count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')),
         count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')
    INTO tot, done FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id WHERE t.site_id = p_site_id;
  IF tot > 0 THEN prog := round(done * 100.0 / tot, 1); ELSE prog := NULL; warnings := warnings || 'no_progress_source'; END IF;
  SELECT count(*) FILTER (WHERE baseline_date IS NOT NULL), count(*) FILTER (WHERE baseline_date IS NOT NULL AND baseline_date <= as_of)
    INTO n_dated, n_due FROM public.baseline_entries WHERE version_id = v.id AND site_id = p_site_id;
  due_share := CASE WHEN n_dated > 0 THEN n_due::numeric / n_dated ELSE NULL END;
  FOR c IN SELECT * FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id ORDER BY currency LOOP
    SELECT * INTO m FROM public.pmo_baseline_cost_matches WHERE version_id = v.id AND site_id = p_site_id AND currency = c.currency;
    ev := CASE WHEN prog IS NULL THEN NULL ELSE round(c.planned_cost * prog / 100, 2) END;
    pv := CASE WHEN due_share IS NULL THEN NULL ELSE round(c.planned_cost * due_share, 2) END;
    IF m.id IS NULL THEN
      IF (cfg ->> 'require_cost_match')::boolean THEN
        reasons := reasons || 'no_cost_match'; all_valid := false;
        curs := curs || jsonb_build_object('currency', c.currency, 'status', 'unavailable', 'planned', c.planned_cost,
          'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL, 'period_id', NULL, 'match', 'missing');
      ELSE
        lab := public.pmo_labour_actual(p_site_id, c.currency, as_of);
        SELECT coalesce(sum(CASE WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric ELSE 0 END)
                 FILTER (WHERE coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'), 0)
          INTO ac FROM public.register_records r
         WHERE r.register_key = 'invoices' AND r.site_id = p_site_id
           AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
        IF (lab ->> 'complete')::boolean THEN
          ac := round(ac + coalesce((lab ->> 'cost')::numeric, 0), 2);
          cpi := CASE WHEN ev IS NULL OR ac <= 0 THEN NULL ELSE round(ev / ac, 2) END;
          spi := CASE WHEN ev IS NULL OR pv IS NULL OR pv <= 0 THEN NULL ELSE round(ev / pv, 2) END;
          eac := CASE WHEN cpi IS NULL OR cpi <= 0 THEN NULL ELSE round(c.planned_cost / cpi, 2) END;
          vac := CASE WHEN eac IS NULL THEN NULL ELSE round(c.planned_cost - eac, 2) END;
          curs := curs || jsonb_build_object('currency', c.currency, 'status', 'valid', 'planned', c.planned_cost,
            'earned', ev, 'actual', ac, 'cpi', cpi, 'spi', spi, 'eac', eac, 'vac', vac, 'period_id', NULL, 'match', 'live');
        ELSE
          reasons := reasons || 'labour_cost_incomplete'; all_valid := false;
          curs := curs || jsonb_build_object('currency', c.currency, 'status', 'unavailable', 'planned', c.planned_cost,
            'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL, 'period_id', NULL, 'match', 'live');
        END IF;
      END IF;
    ELSE
      IF NOT m.labour_cost_complete THEN
        reasons := reasons || 'labour_cost_incomplete'; all_valid := false;
        curs := curs || jsonb_build_object('currency', c.currency, 'status', 'unavailable', 'planned', c.planned_cost,
          'earned', NULL, 'actual', NULL, 'cpi', NULL, 'spi', NULL, 'eac', NULL, 'vac', NULL, 'period_id', m.period_id, 'match', 'stored');
      ELSE
        ac := m.actual_cost;
        cpi := CASE WHEN ev IS NULL OR ac IS NULL OR ac <= 0 THEN NULL ELSE round(ev / ac, 2) END;
        spi := CASE WHEN ev IS NULL OR pv IS NULL OR pv <= 0 THEN NULL ELSE round(ev / pv, 2) END;
        eac := CASE WHEN cpi IS NULL OR cpi <= 0 THEN NULL ELSE round(c.planned_cost / cpi, 2) END;
        vac := CASE WHEN eac IS NULL THEN NULL ELSE round(c.planned_cost - eac, 2) END;
        curs := curs || jsonb_build_object('currency', c.currency, 'status', 'valid', 'planned', c.planned_cost,
          'earned', ev, 'actual', ac, 'cpi', cpi, 'spi', spi, 'eac', eac, 'vac', vac, 'period_id', m.period_id, 'match', 'stored');
      END IF;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id) THEN
    reasons := reasons || 'no_planned_cost'; all_valid := false;
  END IF;
  RETURN jsonb_build_object('site_id', p_site_id, 'status', CASE WHEN all_valid THEN 'valid' ELSE 'unavailable' END,
    'reasons', to_jsonb(reasons), 'warnings', to_jsonb(warnings), 'baseline_version_id', v.id, 'cut_off_date', v.cut_off_date,
    'period_id', (SELECT period_id FROM public.pmo_baseline_cost_matches WHERE version_id = v.id AND site_id = p_site_id ORDER BY currency LIMIT 1),
    'currency', (SELECT currency FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id ORDER BY currency LIMIT 1),
    'planned', (SELECT sum(planned_cost) FROM public.pmo_baseline_costs WHERE version_id = v.id AND site_id = p_site_id),
    'earned', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'earned' ELSE NULL END,
    'actual', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'actual' ELSE NULL END,
    'cpi', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'cpi' ELSE NULL END,
    'spi', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'spi' ELSE NULL END,
    'eac', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'eac' ELSE NULL END,
    'vac', CASE WHEN jsonb_array_length(curs) = 1 THEN curs -> 0 -> 'vac' ELSE NULL END,
    'progress_pct', prog, 'as_of', as_of, 'currencies', curs);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_baseline_costs, public.pmo_baseline_cost_matches TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_baseline_costs, public.pmo_baseline_cost_matches TO pmis_reset_owner;
GRANT SELECT ON public.baseline_versions, public.baseline_entries, public.register_records, public.task_instances, public.task_definitions,
  public.time_entries, public.timesheet_weeks, public.sites, public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_labour_actual(uuid,text,date)', 'baseline_cost_save(uuid,uuid,text,numeric,text)',
    'pmo_baseline_cost_match(uuid,text)', 'pmo_evm_status(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_labour_actual(uuid, text, date), public.baseline_cost_save(uuid, uuid, text, numeric, text),
      public.pmo_baseline_cost_match(uuid, text), public.pmo_evm_status(uuid) TO pmis_app;
    GRANT SELECT ON public.pmo_baseline_costs, public.pmo_baseline_cost_matches TO pmis_app;
    -- Revoke from both app roles in one statement (sham_app is granted directly).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pmo_baseline_costs, public.pmo_baseline_cost_matches FROM %s',
        (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END IF;
END $$;

-- Data reset coverage (0152): the planned costs and the matches belong to the sites part, like the
-- baselines they hang from. data_reset_plan() is patched in place and idempotently; the delete order
-- of data_reset_core lists every table once (matches before costs before the baselines they read).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_baseline_costs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''pmo_baseline_costs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_baseline_cost_matches'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('pmo_baseline_cost_matches' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''pmo_baseline_cost_matches'', ''pmo_baseline_costs'', ' || marker);
    END IF;
  END LOOP;
END $$;
