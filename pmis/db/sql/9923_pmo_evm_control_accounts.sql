-- 9923_pmo_evm_control_accounts: EVM control accounts and variance analysis (VAR/EAC/ETC/VAC/TCPI).
-- Mirror: db/sql/9923_pmo_evm_control_accounts.sql (byte-identical). Additive only, stacked on 9680-9686.
-- The control account code is the same code the WBS structures carry (9921), so cost, schedule and scope meet
-- at one account. Settings pmo.evm.control_accounts default off; while off every function answers not_found.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_evm_control_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar text,
  scope_ref text,
  wbs_code text, obs_code text, cbs_code text,
  cam_id uuid REFERENCES public.users(id),
  budget_at_completion numeric(18,2) NOT NULL DEFAULT 0 CHECK (budget_at_completion >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  earned_value_method text NOT NULL DEFAULT 'percent_complete'
    CHECK (earned_value_method IN ('percent_complete', 'zero_hundred', 'fifty_fifty', 'milestone_weighted', 'apportioned', 'level_of_effort')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_evm_control_accounts_code_live_idx ON public.pmo_evm_control_accounts (code) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_evm_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  control_account_id uuid NOT NULL REFERENCES public.pmo_evm_control_accounts(id),
  period_label text NOT NULL CHECK (char_length(btrim(period_label)) BETWEEN 1 AND 40),
  planned_value numeric(18,2) NOT NULL DEFAULT 0 CHECK (planned_value >= 0),
  earned_value numeric(18,2) NOT NULL DEFAULT 0 CHECK (earned_value >= 0),
  actual_cost numeric(18,2) NOT NULL DEFAULT 0 CHECK (actual_cost >= 0),
  bottom_up_etc numeric(18,2) CHECK (bottom_up_etc IS NULL OR bottom_up_etc >= 0),
  variance_narrative text,
  corrective_action text,
  reported_by uuid NOT NULL REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_evm_periods_live_idx ON public.pmo_evm_periods (control_account_id, period_label) WHERE removed_at IS NULL;

ALTER TABLE public.pmo_evm_control_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_evm_control_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_evm_control_accounts FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_evm_control_accounts FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_evm_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_evm_periods FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_evm_periods FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_evm_periods FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.evm.control_accounts', '{"enabled": false, "currency": "USD", "variance_threshold_pct": 10, "variance_threshold_amount": 0, "require_variance_narrative": true, "eac_method": "cpi_spi", "forecast_methods": ["cpi", "cpi_spi", "budget_rate", "bottom_up"]}'::jsonb, 'EVM control accounts and variance analysis. Off by default; changed only through admin_set_pmo_evm_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_evm_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "currency": "USD", "variance_threshold_pct": 10, "variance_threshold_amount": 0, "require_variance_narrative": true, "eac_method": "cpi_spi", "forecast_methods": ["cpi", "cpi_spi", "budget_rate", "bottom_up"]}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.evm.control_accounts';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_evm_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.pmo_evm_settings(),
    'version', public.settings_etag('pmo.evm.control_accounts'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.evm.control_accounts'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_evm_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "currency": "USD", "variance_threshold_pct": 10, "variance_threshold_amount": 0, "require_variance_narrative": true, "eac_method": "cpi_spi", "forecast_methods": ["cpi", "cpi_spi", "budget_rate", "bottom_up"]}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": false, "currency": "USD", "variance_threshold_pct": 10, "variance_threshold_amount": 0, "require_variance_narrative": true, "eac_method": "cpi_spi", "forecast_methods": ["cpi", "cpi_spi", "budget_rate", "bottom_up"]}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.evm.control_accounts', '{"enabled": false, "currency": "USD", "variance_threshold_pct": 10, "variance_threshold_amount": 0, "require_variance_narrative": true, "eac_method": "cpi_spi", "forecast_methods": ["cpi", "cpi_spi", "budget_rate", "bottom_up"]}'::jsonb, 'EVM control accounts and variance analysis. Off by default; changed only through admin_set_pmo_evm_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.evm.control_accounts' FOR UPDATE;
  cur := public.pmo_evm_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.evm.control_accounts') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.evm.control_accounts';
  PERFORM public.log_audit_write('pmo_evm_settings_update', 'setting', 'pmo.evm.control_accounts', cur, nxt, btrim(p_reason));
  RETURN public.pmo_evm_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.pmo_evm_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.pmo_evm_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- The full variance analysis of one period: CV/SV, CPI/SPI, percent complete/spent, EAC by the chosen
-- method, ETC, VAC and TCPI (to BAC and to EAC). Division by zero answers NULL, never a misleading zero.
CREATE OR REPLACE FUNCTION public.pmo_evm_analysis(p_bac numeric, p_pv numeric, p_ev numeric, p_ac numeric,
  p_method text, p_bottom_up_etc numeric) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cpi numeric; spi numeric; eac numeric; m text := coalesce(p_method, 'cpi_spi');
BEGIN
  cpi := CASE WHEN p_ac > 0 THEN p_ev / p_ac END;
  spi := CASE WHEN p_pv > 0 THEN p_ev / p_pv END;
  eac := CASE m
    WHEN 'cpi' THEN CASE WHEN cpi > 0 THEN p_bac / cpi END
    WHEN 'budget_rate' THEN p_ac + (p_bac - p_ev)
    WHEN 'bottom_up' THEN CASE WHEN p_bottom_up_etc IS NOT NULL THEN p_ac + p_bottom_up_etc END
    ELSE CASE WHEN cpi > 0 AND spi > 0 THEN p_ac + (p_bac - p_ev) / (cpi * spi) END
  END;
  RETURN jsonb_build_object(
    'budget_at_completion', p_bac, 'planned_value', p_pv, 'earned_value', p_ev, 'actual_cost', p_ac,
    'cost_variance', p_ev - p_ac, 'schedule_variance', p_ev - p_pv,
    'cost_variance_pct', CASE WHEN p_ev > 0 THEN round((p_ev - p_ac) / p_ev * 100, 2) END,
    'schedule_variance_pct', CASE WHEN p_pv > 0 THEN round((p_ev - p_pv) / p_pv * 100, 2) END,
    'cpi', CASE WHEN cpi IS NOT NULL THEN round(cpi, 4) END,
    'spi', CASE WHEN spi IS NOT NULL THEN round(spi, 4) END,
    'percent_complete', CASE WHEN p_bac > 0 THEN round(p_ev / p_bac * 100, 2) END,
    'percent_spent', CASE WHEN p_bac > 0 THEN round(p_ac / p_bac * 100, 2) END,
    'eac_method', m,
    'estimate_at_completion', CASE WHEN eac IS NOT NULL THEN round(eac, 2) END,
    'estimate_to_complete', CASE WHEN eac IS NOT NULL THEN round(eac - p_ac, 2) END,
    'variance_at_completion', CASE WHEN eac IS NOT NULL THEN round(p_bac - eac, 2) END,
    'tcpi_bac', CASE WHEN p_bac - p_ac <> 0 THEN round((p_bac - p_ev) / (p_bac - p_ac), 4) END,
    'tcpi_eac', CASE WHEN eac IS NOT NULL AND eac - p_ac <> 0 THEN round((p_bac - p_ev) / (eac - p_ac), 4) END);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_evm_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.pmo_evm_settings();
BEGIN
  PERFORM public.pmo_evm_gate();
  RETURN jsonb_build_object('settings', st,
    'control_accounts', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', a.id, 'code', a.code, 'name_en', a.name_en, 'name_ar', a.name_ar, 'scope_ref', a.scope_ref,
        'wbs_code', a.wbs_code, 'obs_code', a.obs_code, 'cbs_code', a.cbs_code, 'cam_id', a.cam_id,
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
        cam_id, budget_at_completion, currency, earned_value_method, status, created_by, updated_by)
    VALUES (p_body ->> 'code', p_body ->> 'name_en', nullif(p_body ->> 'name_ar', ''), nullif(p_body ->> 'scope_ref', ''),
        nullif(p_body ->> 'wbs_code', ''), nullif(p_body ->> 'obs_code', ''), nullif(p_body ->> 'cbs_code', ''),
        nullif(p_body ->> 'cam_id', '')::uuid, coalesce((p_body ->> 'budget_at_completion')::numeric, 0),
        coalesce(p_body ->> 'currency', 'USD'), coalesce(p_body ->> 'earned_value_method', 'percent_complete'),
        coalesce(p_body ->> 'status', 'open'), actor, actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET
        name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, scope_ref = EXCLUDED.scope_ref,
        wbs_code = EXCLUDED.wbs_code, obs_code = EXCLUDED.obs_code, cbs_code = EXCLUDED.cbs_code,
        cam_id = EXCLUDED.cam_id, budget_at_completion = EXCLUDED.budget_at_completion,
        currency = EXCLUDED.currency, earned_value_method = EXCLUDED.earned_value_method, status = EXCLUDED.status,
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_evm_control_accounts, public.pmo_evm_periods TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_evm_control_accounts, public.pmo_evm_periods TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_evm_settings()', 'pmo_evm_settings_state()', 'admin_set_pmo_evm_settings(jsonb,text,integer)', 'pmo_evm_gate()', 'pmo_evm_analysis(numeric,numeric,numeric,numeric,text,numeric)', 'pmo_evm_json()', 'pmo_evm_save(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_evm_settings_state(), public.admin_set_pmo_evm_settings(jsonb,text,integer), public.pmo_evm_json(), public.pmo_evm_save(text,jsonb,text) TO pmis_app;
    -- Revoke from both app roles in one statement (sham_app is granted directly).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.pmo_evm_control_accounts, public.pmo_evm_periods FROM %s',
        (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END IF;
END $$;


-- Data reset coverage (0152): the new tables are classified delete/sites in data_reset_plan()
-- and placed in the delete order of data_reset_core() (children before parents, before the sites).
-- Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_evm_periods''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_evm_periods'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_evm_control_accounts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0;
BEGIN
  -- data_reset_core has two overloads (0152): the seven-argument core that
  -- carries the delete order, and the five-argument operator wrapper that
  -- only forwards to it. Patch the overload that carries the
  -- 'baseline_entries', 'baseline_versions' delete-order anchor and skip
  -- the wrapper; the anchor must be found in exactly that overload.
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      hit := hit + 1;
      IF position('''pmo_evm_periods''' IN def) = 0 THEN
        EXECUTE replace(def, '''baseline_entries'', ''baseline_versions'',',
          '''pmo_evm_periods'', ''pmo_evm_control_accounts'', ''baseline_entries'', ''baseline_versions'',');
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_evm_control_accounts_applied', 'workflow', NULL, jsonb_build_object('migration', 9923, 'note', 'EVM control accounts and variance analysis with EAC/ETC/VAC/TCPI, off by default.'),
        'Global-comparison gaps (migration 9923): EVM control accounts and variance analysis with EAC/ETC/VAC/TCPI, off by default.');

-- PLC tolerance settings (PLC-069/070/071, 2026-12-14): stored caps in the
-- settings table, off by default, changed only through
-- admin_set_pmo_plc_tolerance_settings (admin, reason, version, audited).
-- A locked cap already stored can never be removed or loosened by a later
-- save; the refusal names its source. No new table, no new migration
-- number: 9923 is extended in place and its mirror stays byte-identical.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.plc.tolerance', '{"enabled": false, "escalate_to": "portfolio_owner", "splitting_window_days": 30, "caps": []}'::jsonb, 'PLC tolerance limits per dimension and level (PLC-069/070/071). Off by default; changed only through admin_set_pmo_plc_tolerance_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_plc_tolerance_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "escalate_to": "portfolio_owner", "splitting_window_days": 30, "caps": []}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.plc.tolerance';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_plc_tolerance_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.pmo_plc_tolerance_settings(),
    'version', public.settings_etag('pmo.plc.tolerance'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.plc.tolerance'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_plc_tolerance_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; cap jsonb; locked_cap jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('enabled','escalate_to','splitting_window_days','caps'))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR coalesce(btrim(p_body ->> 'escalate_to'), '') = ''
     OR jsonb_typeof(p_body -> 'splitting_window_days') <> 'number'
     OR (p_body ->> 'splitting_window_days')::numeric NOT BETWEEN 1 AND 365
     OR jsonb_typeof(p_body -> 'caps') <> 'array'
     OR jsonb_array_length(p_body -> 'caps') > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'PLC tolerance settings carry enabled, escalate_to, splitting_window_days (1-365) and at most 100 caps.')));
  END IF;
  FOR cap IN SELECT value FROM jsonb_array_elements(p_body -> 'caps') LOOP
    IF jsonb_typeof(cap) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(cap) x WHERE x NOT IN ('level','dimension','source','absolute','relative_pct','unit','locked'))
       OR cap ->> 'level' NOT IN ('system','organisation','portfolio','project_type','project','stage','wbs_package')
       OR cap ->> 'dimension' NOT IN ('time','cost','scope','quality','benefit','risk')
       OR coalesce(btrim(cap ->> 'source'), '') = ''
       OR coalesce(btrim(cap ->> 'unit'), '') = ''
       OR (cap -> 'absolute' IS NULL AND cap -> 'relative_pct' IS NULL)
       OR (cap -> 'absolute' IS NOT NULL AND cap -> 'absolute' <> 'null'::jsonb AND (jsonb_typeof(cap -> 'absolute') <> 'number' OR (cap ->> 'absolute')::numeric < 0))
       OR (cap -> 'relative_pct' IS NOT NULL AND cap -> 'relative_pct' <> 'null'::jsonb AND (jsonb_typeof(cap -> 'relative_pct') <> 'number' OR (cap ->> 'relative_pct')::numeric NOT BETWEEN 0 AND 1000))
       OR (cap -> 'locked' IS NOT NULL AND jsonb_typeof(cap -> 'locked') <> 'boolean') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/settings/caps', 'invalid', 'Each cap carries a known level and dimension, a source, a unit and an absolute and/or relative cap.')));
    END IF;
  END LOOP;
  nxt := ('{"enabled": false, "escalate_to": "portfolio_owner", "splitting_window_days": 30, "caps": []}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.plc.tolerance', '{"enabled": false, "escalate_to": "portfolio_owner", "splitting_window_days": 30, "caps": []}'::jsonb, 'PLC tolerance limits per dimension and level (PLC-069/070/071). Off by default; changed only through admin_set_pmo_plc_tolerance_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.plc.tolerance' FOR UPDATE;
  cur := public.pmo_plc_tolerance_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.plc.tolerance') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  -- A locked cap already stored is never removed or loosened (PLC-069).
  FOR locked_cap IN SELECT value FROM jsonb_array_elements(coalesce(cur -> 'caps', '[]'::jsonb)) WHERE coalesce((value ->> 'locked')::boolean, false) LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nxt -> 'caps') c WHERE c = locked_cap) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/settings/caps', 'invalid',
          'Locked tolerance cap from ' || (locked_cap ->> 'source') || ' (' || (locked_cap ->> 'level') || '/' || (locked_cap ->> 'dimension') || ') cannot be removed or loosened.')));
    END IF;
  END LOOP;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.plc.tolerance';
  PERFORM public.log_audit_write('pmo_plc_tolerance_settings_update', 'setting', 'pmo.plc.tolerance', cur, nxt, btrim(p_reason));
  RETURN public.pmo_plc_tolerance_settings_state();
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_plc_tolerance_settings_state(), public.admin_set_pmo_plc_tolerance_settings(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;

-- PLC governance settings (PLC-063..068, 2026-12-14): stored responsibility
-- matrix and decision policy in the settings table, off by default, changed
-- only through admin_set_pmo_plc_governance_settings (admin, reason,
-- version, audited). A locked matrix row already stored can never be
-- removed or loosened by a later save; the refusal names its scope. No new
-- table, no new migration number: 9923 is extended in place and its mirror
-- stays byte-identical.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.plc.governance', '{"enabled": false, "matrix": [], "decision": {"quorum_min": 2, "majority_pct": 50, "veto_roles": ["accountable"], "abstain_counts_toward_quorum": false, "absence_effect": "escalate"}, "separation": {"creator_cannot_approve": true, "approver_cannot_execute": true, "executor_cannot_verify": true, "exception_requester_cannot_grant": true}, "delegation": {"allow_subdelegation": false, "max_days": 30, "max_amount": null}, "alternate": {"activation": "either", "absence_hours": 24}, "revocation": {"reassign_to": "accountable"}, "escalation": {"steps": [{"step": "reminder", "after_hours": 24, "reason": "decision waiting"}, {"step": "alternate", "after_hours": 48, "reason": "approver absent"}, {"step": "higher", "after_hours": 72, "reason": "still undecided"}, {"step": "committee", "after_hours": 120, "reason": "committee or portfolio owner"}]}}'::jsonb, 'PLC responsibility matrix and decision policy (PLC-063..068). Off by default; changed only through admin_set_pmo_plc_governance_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_plc_governance_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "matrix": [], "decision": {"quorum_min": 2, "majority_pct": 50, "veto_roles": ["accountable"], "abstain_counts_toward_quorum": false, "absence_effect": "escalate"}, "separation": {"creator_cannot_approve": true, "approver_cannot_execute": true, "executor_cannot_verify": true, "exception_requester_cannot_grant": true}, "delegation": {"allow_subdelegation": false, "max_days": 30, "max_amount": null}, "alternate": {"activation": "either", "absence_hours": 24}, "revocation": {"reassign_to": "accountable"}, "escalation": {"steps": [{"step": "reminder", "after_hours": 24, "reason": "decision waiting"}, {"step": "alternate", "after_hours": 48, "reason": "approver absent"}, {"step": "higher", "after_hours": 72, "reason": "still undecided"}, {"step": "committee", "after_hours": 120, "reason": "committee or portfolio owner"}]}}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.plc.governance';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_plc_governance_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.pmo_plc_governance_settings(),
    'version', public.settings_etag('pmo.plc.governance'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.plc.governance'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_plc_governance_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; row_ jsonb; locked_row jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('enabled','matrix','decision','separation','delegation','alternate','revocation','escalation'))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_body -> 'matrix') <> 'array'
     OR jsonb_array_length(p_body -> 'matrix') > 200
     OR jsonb_typeof(p_body -> 'decision') <> 'object'
     OR jsonb_typeof(p_body -> 'separation') <> 'object'
     OR jsonb_typeof(p_body -> 'delegation') <> 'object'
     OR jsonb_typeof(p_body -> 'alternate') <> 'object'
     OR jsonb_typeof(p_body -> 'revocation') <> 'object'
     OR jsonb_typeof(p_body -> 'escalation') <> 'object'
     OR (p_body -> 'decision' ->> 'quorum_min')::numeric NOT BETWEEN 1 AND 50
     OR (p_body -> 'decision' ->> 'majority_pct')::numeric NOT BETWEEN 1 AND 100
     OR (p_body -> 'decision' ->> 'absence_effect') NOT IN ('escalate','alternate','block')
     OR (p_body -> 'alternate' ->> 'activation') NOT IN ('manual','automatic','either')
     OR (p_body -> 'revocation' ->> 'reassign_to') NOT IN ('accountable','alternate','committee') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'PLC governance settings carry enabled, a matrix of at most 200 rows, and decision, separation, delegation, alternate, revocation and escalation policy.')));
  END IF;
  FOR row_ IN SELECT value FROM jsonb_array_elements(p_body -> 'matrix') LOOP
    IF jsonb_typeof(row_) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(row_) x WHERE x NOT IN ('scope_type','scope_ref','accountable','executor','reviewer','approver','consultant','informed','locked'))
       OR row_ ->> 'scope_type' NOT IN ('project','stage','gate','wbs_package','record_type')
       OR coalesce(btrim(row_ ->> 'scope_ref'), '') = ''
       OR coalesce(btrim(row_ ->> 'accountable'), '') = ''
       OR coalesce(btrim(row_ ->> 'executor'), '') = ''
       OR coalesce(btrim(row_ ->> 'reviewer'), '') = ''
       OR coalesce(btrim(row_ ->> 'approver'), '') = ''
       OR jsonb_typeof(row_ -> 'consultant') <> 'array'
       OR jsonb_typeof(row_ -> 'informed') <> 'array'
       OR (row_ -> 'locked' IS NOT NULL AND jsonb_typeof(row_ -> 'locked') <> 'boolean') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/settings/matrix', 'invalid', 'Each matrix row carries a known scope type and ref, exactly one accountable, an executor, a reviewer, an approver, and consultant and informed lists (PLC-063).')));
    END IF;
  END LOOP;
  nxt := ('{"enabled": false, "matrix": [], "decision": {"quorum_min": 2, "majority_pct": 50, "veto_roles": ["accountable"], "abstain_counts_toward_quorum": false, "absence_effect": "escalate"}, "separation": {"creator_cannot_approve": true, "approver_cannot_execute": true, "executor_cannot_verify": true, "exception_requester_cannot_grant": true}, "delegation": {"allow_subdelegation": false, "max_days": 30, "max_amount": null}, "alternate": {"activation": "either", "absence_hours": 24}, "revocation": {"reassign_to": "accountable"}, "escalation": {"steps": [{"step": "reminder", "after_hours": 24, "reason": "decision waiting"}, {"step": "alternate", "after_hours": 48, "reason": "approver absent"}, {"step": "higher", "after_hours": 72, "reason": "still undecided"}, {"step": "committee", "after_hours": 120, "reason": "committee or portfolio owner"}]}}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.plc.governance', '{"enabled": false, "matrix": [], "decision": {"quorum_min": 2, "majority_pct": 50, "veto_roles": ["accountable"], "abstain_counts_toward_quorum": false, "absence_effect": "escalate"}, "separation": {"creator_cannot_approve": true, "approver_cannot_execute": true, "executor_cannot_verify": true, "exception_requester_cannot_grant": true}, "delegation": {"allow_subdelegation": false, "max_days": 30, "max_amount": null}, "alternate": {"activation": "either", "absence_hours": 24}, "revocation": {"reassign_to": "accountable"}, "escalation": {"steps": [{"step": "reminder", "after_hours": 24, "reason": "decision waiting"}, {"step": "alternate", "after_hours": 48, "reason": "approver absent"}, {"step": "higher", "after_hours": 72, "reason": "still undecided"}, {"step": "committee", "after_hours": 120, "reason": "committee or portfolio owner"}]}}'::jsonb, 'PLC responsibility matrix and decision policy (PLC-063..068). Off by default; changed only through admin_set_pmo_plc_governance_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.plc.governance' FOR UPDATE;
  cur := public.pmo_plc_governance_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.plc.governance') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  -- A locked matrix row already stored is never removed or loosened (PLC-063).
  FOR locked_row IN SELECT value FROM jsonb_array_elements(coalesce(cur -> 'matrix', '[]'::jsonb)) WHERE coalesce((value ->> 'locked')::boolean, false) LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(nxt -> 'matrix') c WHERE c = locked_row) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/settings/matrix', 'invalid',
          'Locked responsibility row ' || (locked_row ->> 'scope_type') || '/' || (locked_row ->> 'scope_ref') || ' cannot be removed or loosened.')));
    END IF;
  END LOOP;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.plc.governance';
  PERFORM public.log_audit_write('pmo_plc_governance_settings_update', 'setting', 'pmo.plc.governance', cur, nxt, btrim(p_reason));
  RETURN public.pmo_plc_governance_settings_state();
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_plc_governance_settings_state(), public.admin_set_pmo_plc_governance_settings(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;
