-- 9922_pmo_governance: financial delegation limits, management-by-exception tolerances, NPV/IRR investment
-- appraisal and the mandatory red-status narrative. Mirror: db/sql/9922_pmo_governance.sql (byte-identical).
-- Additive only, stacked on 9690-9699. Settings pmo.governance default off; while off every function answers
-- not_found. Writes need admin.settings edit (the existing pmo-features door), a reason, and are audited.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_delegation_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  role_code text NOT NULL CHECK (char_length(btrim(role_code)) BETWEEN 1 AND 60),
  holder_id uuid REFERENCES public.users(id),
  category text NOT NULL DEFAULT 'expenditure'
    CHECK (category IN ('expenditure', 'contract', 'change', 'contingency_draw', 'write_off', 'procurement')),
  limit_amount numeric(18,2) NOT NULL CHECK (limit_amount >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  per_transaction boolean NOT NULL DEFAULT true,
  requires_second_approval_above numeric(18,2) CHECK (requires_second_approval_above IS NULL OR requires_second_approval_above >= 0),
  valid_from date, valid_to date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'expired')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX pmo_delegation_limits_code_live_idx ON public.pmo_delegation_limits (code) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_tolerances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('portfolio', 'programme', 'project', 'stage')),
  scope_ref text NOT NULL CHECK (char_length(btrim(scope_ref)) BETWEEN 1 AND 80),
  dimension text NOT NULL CHECK (dimension IN ('cost', 'schedule', 'scope', 'benefit', 'risk', 'quality')),
  tolerance_pct numeric(8,2) CHECK (tolerance_pct IS NULL OR tolerance_pct >= 0),
  tolerance_days integer CHECK (tolerance_days IS NULL OR tolerance_days >= 0),
  tolerance_amount numeric(18,2) CHECK (tolerance_amount IS NULL OR tolerance_amount >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  escalation_role text NOT NULL DEFAULT 'sponsor',
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_tolerances_live_idx ON public.pmo_tolerances (scope_kind, scope_ref, dimension) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_investment_appraisals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar text,
  scope_ref text,
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  discount_rate_pct numeric(8,4) NOT NULL DEFAULT 8 CHECK (discount_rate_pct > -100),
  cash_flows jsonb NOT NULL DEFAULT '[]'::jsonb,
  npv numeric(18,2), irr_pct numeric(10,4), payback_periods numeric(10,2),
  recommendation text CHECK (recommendation IS NULL OR recommendation IN ('proceed', 'proceed_with_conditions', 'defer', 'reject')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_investment_appraisals_code_live_idx ON public.pmo_investment_appraisals (code) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_status_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('portfolio', 'programme', 'project')),
  scope_ref text NOT NULL CHECK (char_length(btrim(scope_ref)) BETWEEN 1 AND 80),
  period_label text NOT NULL CHECK (char_length(btrim(period_label)) BETWEEN 1 AND 40),
  overall_rag text NOT NULL CHECK (overall_rag IN ('green', 'amber', 'red')),
  cost_rag text CHECK (cost_rag IS NULL OR cost_rag IN ('green', 'amber', 'red')),
  schedule_rag text CHECK (schedule_rag IS NULL OR schedule_rag IN ('green', 'amber', 'red')),
  scope_rag text CHECK (scope_rag IS NULL OR scope_rag IN ('green', 'amber', 'red')),
  benefit_rag text CHECK (benefit_rag IS NULL OR benefit_rag IN ('green', 'amber', 'red')),
  risk_rag text CHECK (risk_rag IS NULL OR risk_rag IN ('green', 'amber', 'red')),
  narrative text,
  recovery_plan text,
  decision_needed text,
  reported_by uuid NOT NULL REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_status_reports_live_idx ON public.pmo_status_reports (scope_kind, scope_ref, period_label) WHERE removed_at IS NULL;

ALTER TABLE public.pmo_delegation_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_delegation_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_delegation_limits FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_delegation_limits FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_tolerances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_tolerances FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_tolerances FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_tolerances FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_investment_appraisals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_investment_appraisals FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_investment_appraisals FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_investment_appraisals FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_status_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_status_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_status_reports FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_status_reports FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.governance', '{"enabled": false, "currency": "USD", "discount_rate_pct": 8, "hurdle_rate_pct": 10, "require_red_narrative": true, "red_narrative_min_chars": 80, "tolerance_defaults": {"cost_pct": 10, "schedule_days": 10, "scope_pct": 5, "benefit_pct": 10, "risk_exposure_pct": 15}, "escalation_roles": ["sponsor", "programme_manager", "pmo_lead"]}'::jsonb, 'PMO governance: delegation limits, tolerances, NPV/IRR appraisal, red-status narrative. Off by default; changed only through admin_set_pmo_governance_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_governance_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "currency": "USD", "discount_rate_pct": 8, "hurdle_rate_pct": 10, "require_red_narrative": true, "red_narrative_min_chars": 80, "tolerance_defaults": {"cost_pct": 10, "schedule_days": 10, "scope_pct": 5, "benefit_pct": 10, "risk_exposure_pct": 15}, "escalation_roles": ["sponsor", "programme_manager", "pmo_lead"]}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.governance';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_governance_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.pmo_governance_settings(),
    'version', public.settings_etag('pmo.governance'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.governance'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_governance_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "currency": "USD", "discount_rate_pct": 8, "hurdle_rate_pct": 10, "require_red_narrative": true, "red_narrative_min_chars": 80, "tolerance_defaults": {"cost_pct": 10, "schedule_days": 10, "scope_pct": 5, "benefit_pct": 10, "risk_exposure_pct": 15}, "escalation_roles": ["sponsor", "programme_manager", "pmo_lead"]}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": false, "currency": "USD", "discount_rate_pct": 8, "hurdle_rate_pct": 10, "require_red_narrative": true, "red_narrative_min_chars": 80, "tolerance_defaults": {"cost_pct": 10, "schedule_days": 10, "scope_pct": 5, "benefit_pct": 10, "risk_exposure_pct": 15}, "escalation_roles": ["sponsor", "programme_manager", "pmo_lead"]}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.governance', '{"enabled": false, "currency": "USD", "discount_rate_pct": 8, "hurdle_rate_pct": 10, "require_red_narrative": true, "red_narrative_min_chars": 80, "tolerance_defaults": {"cost_pct": 10, "schedule_days": 10, "scope_pct": 5, "benefit_pct": 10, "risk_exposure_pct": 15}, "escalation_roles": ["sponsor", "programme_manager", "pmo_lead"]}'::jsonb, 'PMO governance: delegation limits, tolerances, NPV/IRR appraisal, red-status narrative. Off by default; changed only through admin_set_pmo_governance_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.governance' FOR UPDATE;
  cur := public.pmo_governance_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.governance') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.governance';
  PERFORM public.log_audit_write('pmo_governance_settings_update', 'setting', 'pmo.governance', cur, nxt, btrim(p_reason));
  RETURN public.pmo_governance_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.pmo_governance_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.pmo_governance_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- NPV of periodic cash flows [{period, amount}] at a discount rate percent; period 0 is undiscounted.
CREATE OR REPLACE FUNCTION public.pmo_npv(p_cash_flows jsonb, p_rate_pct numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT round(coalesce(sum((e ->> 'amount')::numeric / power(1 + p_rate_pct / 100.0, (e ->> 'period')::numeric)), 0), 2)
    FROM jsonb_array_elements(coalesce(p_cash_flows, '[]'::jsonb)) e
$$;

-- IRR by bisection on NPV over (-99%, 1000%); NULL when NPV does not change sign on that range.
CREATE OR REPLACE FUNCTION public.pmo_irr(p_cash_flows jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lo numeric := -99; hi numeric := 1000; mid numeric; flo numeric; fmid numeric; i int;
BEGIN
  flo := public.pmo_npv(p_cash_flows, lo);
  IF flo = 0 THEN RETURN lo; END IF;
  IF sign(flo) = sign(public.pmo_npv(p_cash_flows, hi)) THEN RETURN NULL; END IF;
  FOR i IN 1..100 LOOP
    mid := (lo + hi) / 2; fmid := public.pmo_npv(p_cash_flows, mid);
    IF abs(fmid) < 0.01 THEN RETURN round(mid, 4); END IF;
    IF sign(fmid) = sign(flo) THEN lo := mid; flo := fmid; ELSE hi := mid; END IF;
  END LOOP;
  RETURN round((lo + hi) / 2, 4);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_governance_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.pmo_governance_gate();
  RETURN jsonb_build_object('settings', public.pmo_governance_settings(),
    'delegation_limits', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (
      SELECT id, code, role_code, holder_id, category, limit_amount, currency, per_transaction,
             requires_second_approval_above, valid_from, valid_to, status, version
        FROM public.pmo_delegation_limits WHERE removed_at IS NULL) x), '[]'::jsonb),
    'tolerances', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.scope_kind, y.scope_ref, y.dimension) FROM (
      SELECT id, scope_kind, scope_ref, dimension, tolerance_pct, tolerance_days, tolerance_amount, currency,
             escalation_role, version FROM public.pmo_tolerances WHERE removed_at IS NULL) y), '[]'::jsonb),
    'appraisals', coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY z.code) FROM (
      SELECT id, code, title_en, title_ar, scope_ref, currency, discount_rate_pct, cash_flows, npv, irr_pct,
             payback_periods, recommendation, version
        FROM public.pmo_investment_appraisals WHERE removed_at IS NULL) z), '[]'::jsonb),
    'status_reports', coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.period_label DESC) FROM (
      SELECT id, scope_kind, scope_ref, period_label, overall_rag, cost_rag, schedule_rag, scope_rag, benefit_rag,
             risk_rag, narrative, recovery_plan, decision_needed, reported_by, version
        FROM public.pmo_status_reports WHERE removed_at IS NULL) w), '[]'::jsonb));
END $$;

-- May this role/holder approve this amount in this category today? The highest active matching limit decides;
-- above the second-approval threshold a second approver is required. Management by exception reads the same answer.
CREATE OR REPLACE FUNCTION public.pmo_delegation_check(p_role text, p_holder uuid, p_category text, p_amount numeric, p_currency text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim public.pmo_delegation_limits%ROWTYPE;
BEGIN
  PERFORM public.pmo_governance_gate();
  SELECT * INTO lim FROM public.pmo_delegation_limits
   WHERE removed_at IS NULL AND status = 'active' AND category = p_category AND currency = coalesce(p_currency, 'USD')
     AND (role_code = p_role OR (p_holder IS NOT NULL AND holder_id = p_holder))
     AND (valid_from IS NULL OR valid_from <= current_date) AND (valid_to IS NULL OR valid_to >= current_date)
   ORDER BY limit_amount DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'no_active_delegation', 'second_approval_required', true);
  END IF;
  RETURN jsonb_build_object('allowed', p_amount <= lim.limit_amount, 'limit_amount', lim.limit_amount,
    'currency', lim.currency, 'code', lim.code,
    'second_approval_required', lim.requires_second_approval_above IS NOT NULL AND p_amount > lim.requires_second_approval_above);
END $$;

-- Is a variance inside tolerance, or an exception to escalate? Compares against the stored tolerance, else the defaults.
CREATE OR REPLACE FUNCTION public.pmo_tolerance_check(p_scope_kind text, p_scope_ref text, p_dimension text,
  p_variance_pct numeric, p_variance_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_tolerances%ROWTYPE; st jsonb := public.pmo_governance_settings(); tol_pct numeric; tol_days int; esc text;
BEGIN
  PERFORM public.pmo_governance_gate();
  SELECT * INTO t FROM public.pmo_tolerances
   WHERE removed_at IS NULL AND scope_kind = p_scope_kind AND scope_ref = p_scope_ref AND dimension = p_dimension;
  tol_pct := coalesce(t.tolerance_pct, (st #>> ARRAY['tolerance_defaults', p_dimension || '_pct'])::numeric);
  tol_days := coalesce(t.tolerance_days, (st #>> ARRAY['tolerance_defaults', 'schedule_days'])::int);
  esc := coalesce(t.escalation_role, 'sponsor');
  RETURN jsonb_build_object('within_tolerance',
      (p_variance_pct IS NULL OR tol_pct IS NULL OR abs(p_variance_pct) <= tol_pct)
      AND (p_variance_days IS NULL OR tol_days IS NULL OR abs(p_variance_days) <= tol_days),
    'tolerance_pct', tol_pct, 'tolerance_days', tol_days, 'escalation_role', esc,
    'exception', NOT ((p_variance_pct IS NULL OR tol_pct IS NULL OR abs(p_variance_pct) <= tol_pct)
      AND (p_variance_days IS NULL OR tol_days IS NULL OR abs(p_variance_days) <= tol_days)));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_governance_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.pmo_governance_settings(); nid uuid; ver int;
        v_npv numeric; v_irr numeric; cum numeric; pb numeric; e jsonb;
BEGIN
  PERFORM public.pmo_governance_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind = 'delegation_limit' THEN
    INSERT INTO public.pmo_delegation_limits (code, role_code, holder_id, category, limit_amount, currency,
        per_transaction, requires_second_approval_above, valid_from, valid_to, status, created_by, updated_by)
    VALUES (p_body ->> 'code', p_body ->> 'role_code', nullif(p_body ->> 'holder_id', '')::uuid,
        coalesce(p_body ->> 'category', 'expenditure'), (p_body ->> 'limit_amount')::numeric,
        coalesce(p_body ->> 'currency', 'USD'), coalesce((p_body ->> 'per_transaction')::boolean, true),
        nullif(p_body ->> 'requires_second_approval_above', '')::numeric,
        nullif(p_body ->> 'valid_from', '')::date, nullif(p_body ->> 'valid_to', '')::date,
        coalesce(p_body ->> 'status', 'active'), actor, actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET
        role_code = EXCLUDED.role_code, holder_id = EXCLUDED.holder_id, category = EXCLUDED.category,
        limit_amount = EXCLUDED.limit_amount, currency = EXCLUDED.currency, per_transaction = EXCLUDED.per_transaction,
        requires_second_approval_above = EXCLUDED.requires_second_approval_above,
        valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to, status = EXCLUDED.status,
        version = public.pmo_delegation_limits.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'tolerance' THEN
    INSERT INTO public.pmo_tolerances (scope_kind, scope_ref, dimension, tolerance_pct, tolerance_days,
        tolerance_amount, currency, escalation_role, created_by, updated_by)
    VALUES (p_body ->> 'scope_kind', p_body ->> 'scope_ref', p_body ->> 'dimension',
        nullif(p_body ->> 'tolerance_pct', '')::numeric, nullif(p_body ->> 'tolerance_days', '')::int,
        nullif(p_body ->> 'tolerance_amount', '')::numeric, nullif(p_body ->> 'currency', ''),
        coalesce(p_body ->> 'escalation_role', 'sponsor'), actor, actor)
    ON CONFLICT (scope_kind, scope_ref, dimension) WHERE removed_at IS NULL DO UPDATE SET
        tolerance_pct = EXCLUDED.tolerance_pct, tolerance_days = EXCLUDED.tolerance_days,
        tolerance_amount = EXCLUDED.tolerance_amount, currency = EXCLUDED.currency,
        escalation_role = EXCLUDED.escalation_role,
        version = public.pmo_tolerances.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'appraisal' THEN
    v_npv := public.pmo_npv(coalesce(p_body -> 'cash_flows', '[]'::jsonb),
                            coalesce((p_body ->> 'discount_rate_pct')::numeric, (st ->> 'discount_rate_pct')::numeric, 8));
    v_irr := public.pmo_irr(coalesce(p_body -> 'cash_flows', '[]'::jsonb));
    cum := 0; pb := NULL;
    FOR e IN SELECT value FROM jsonb_array_elements(coalesce(p_body -> 'cash_flows', '[]'::jsonb))
             ORDER BY (value ->> 'period')::numeric LOOP
      cum := cum + (e ->> 'amount')::numeric;
      IF pb IS NULL AND cum >= 0 AND (e ->> 'period')::numeric > 0 THEN pb := (e ->> 'period')::numeric; END IF;
    END LOOP;
    INSERT INTO public.pmo_investment_appraisals (code, title_en, title_ar, scope_ref, currency, discount_rate_pct,
        cash_flows, npv, irr_pct, payback_periods, recommendation, created_by, updated_by)
    VALUES (p_body ->> 'code', p_body ->> 'title_en', nullif(p_body ->> 'title_ar', ''), nullif(p_body ->> 'scope_ref', ''),
        coalesce(p_body ->> 'currency', 'USD'),
        coalesce((p_body ->> 'discount_rate_pct')::numeric, (st ->> 'discount_rate_pct')::numeric, 8),
        coalesce(p_body -> 'cash_flows', '[]'::jsonb), v_npv, v_irr, pb,
        nullif(p_body ->> 'recommendation', ''), actor, actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET
        title_en = EXCLUDED.title_en, title_ar = EXCLUDED.title_ar, scope_ref = EXCLUDED.scope_ref,
        currency = EXCLUDED.currency, discount_rate_pct = EXCLUDED.discount_rate_pct, cash_flows = EXCLUDED.cash_flows,
        npv = EXCLUDED.npv, irr_pct = EXCLUDED.irr_pct, payback_periods = EXCLUDED.payback_periods,
        recommendation = EXCLUDED.recommendation,
        version = public.pmo_investment_appraisals.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
    RETURN jsonb_build_object('id', nid, 'version', ver, 'npv', v_npv, 'irr_pct', v_irr, 'payback_periods', pb,
      'above_hurdle', v_irr IS NOT NULL AND v_irr >= coalesce((st ->> 'hurdle_rate_pct')::numeric, 10));
  ELSIF p_kind = 'status_report' THEN
    -- The mandatory red narrative: a red overall (or any red dimension) needs the narrative, the recovery
    -- plan and the decision needed, at the configured minimum length, when the setting requires it.
    IF coalesce((st ->> 'require_red_narrative')::boolean, true)
       AND 'red' IN (p_body ->> 'overall_rag', p_body ->> 'cost_rag', p_body ->> 'schedule_rag',
                     p_body ->> 'scope_rag', p_body ->> 'benefit_rag', p_body ->> 'risk_rag')
       AND (char_length(btrim(coalesce(p_body ->> 'narrative', ''))) < coalesce((st ->> 'red_narrative_min_chars')::int, 80)
            OR char_length(btrim(coalesce(p_body ->> 'recovery_plan', ''))) = 0
            OR char_length(btrim(coalesce(p_body ->> 'decision_needed', ''))) = 0) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/narrative', 'required',
          'A red status needs a narrative of the configured minimum length, a recovery plan and the decision needed.')));
    END IF;
    INSERT INTO public.pmo_status_reports (scope_kind, scope_ref, period_label, overall_rag, cost_rag, schedule_rag,
        scope_rag, benefit_rag, risk_rag, narrative, recovery_plan, decision_needed, reported_by)
    VALUES (p_body ->> 'scope_kind', p_body ->> 'scope_ref', p_body ->> 'period_label', p_body ->> 'overall_rag',
        nullif(p_body ->> 'cost_rag', ''), nullif(p_body ->> 'schedule_rag', ''), nullif(p_body ->> 'scope_rag', ''),
        nullif(p_body ->> 'benefit_rag', ''), nullif(p_body ->> 'risk_rag', ''),
        nullif(btrim(coalesce(p_body ->> 'narrative', '')), ''),
        nullif(btrim(coalesce(p_body ->> 'recovery_plan', '')), ''),
        nullif(btrim(coalesce(p_body ->> 'decision_needed', '')), ''), actor)
    ON CONFLICT (scope_kind, scope_ref, period_label) WHERE removed_at IS NULL DO UPDATE SET
        overall_rag = EXCLUDED.overall_rag, cost_rag = EXCLUDED.cost_rag, schedule_rag = EXCLUDED.schedule_rag,
        scope_rag = EXCLUDED.scope_rag, benefit_rag = EXCLUDED.benefit_rag, risk_rag = EXCLUDED.risk_rag,
        narrative = EXCLUDED.narrative, recovery_plan = EXCLUDED.recovery_plan,
        decision_needed = EXCLUDED.decision_needed, reported_by = actor,
        version = public.pmo_status_reports.version + 1, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid', 'delegation_limit, tolerance, appraisal or status_report.')));
  END IF;
  PERFORM public.log_audit_write('pmo_governance_' || p_kind || '_save', 'pmo_governance', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'version', ver);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_delegation_limits, public.pmo_tolerances, public.pmo_investment_appraisals, public.pmo_status_reports TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_delegation_limits, public.pmo_tolerances, public.pmo_investment_appraisals, public.pmo_status_reports TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_governance_settings()', 'pmo_governance_settings_state()', 'admin_set_pmo_governance_settings(jsonb,text,integer)', 'pmo_governance_gate()', 'pmo_npv(jsonb,numeric)', 'pmo_irr(jsonb)', 'pmo_governance_json()', 'pmo_delegation_check(text,uuid,text,numeric,text)', 'pmo_tolerance_check(text,text,text,numeric,integer)', 'pmo_governance_save(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_governance_settings_state(), public.admin_set_pmo_governance_settings(jsonb,text,integer), public.pmo_governance_json(), public.pmo_delegation_check(text,uuid,text,numeric,text), public.pmo_tolerance_check(text,text,text,numeric,integer), public.pmo_governance_save(text,jsonb,text) TO pmis_app;
    EXECUTE 'REVOKE ALL ON public.pmo_delegation_limits, public.pmo_tolerances, public.pmo_investment_appraisals, public.pmo_status_reports FROM ' || CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END;
  END IF;
END $$;


-- Data reset coverage (0152): the new tables are classified delete/sites in data_reset_plan()
-- and placed in the delete order of data_reset_core() (children before parents, before the sites).
-- Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_status_reports''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_status_reports'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_investment_appraisals'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_tolerances'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_delegation_limits'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_status_reports''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_status_reports'', ''pmo_investment_appraisals'', ''pmo_tolerances'', ''pmo_delegation_limits'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_governance_applied', 'workflow', NULL, jsonb_build_object('migration', 9922, 'note', 'Delegation limits, tolerances, NPV/IRR appraisal and mandatory red-status narrative, off by default.'),
        'Global-comparison gaps (migration 9922): Delegation limits, tolerances, NPV/IRR appraisal and mandatory red-status narrative, off by default.');

-- Settings registry declaration (9639): the key seeded above is declared with its owner door and screen.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.governance', 'pmo', 'object', '{"enabled": false}'::jsonb, 'admin_set_pmo_governance_settings', '/settings/data/features', 'PMO governance: delegation limits, tolerances, appraisal and red-status narrative, off by default (migration 9922).', 'pmo settings registry: key seeded in this migration, declared with its seed shape', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"data/features","label_en":"PMO governance","label_ar":"حوكمة مكتب إدارة المشاريع","order":121}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/features","en":"PMO governance","ar":"حوكمة مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
