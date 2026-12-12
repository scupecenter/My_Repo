-- 9924_pmo_risk_appetite_reserve: risk appetite and contingency/management reserve.
-- Mirror: db/sql/9924_pmo_risk_appetite_reserve.sql (byte-identical). Additive only, stacked on 9794.
-- Settings pmo.risk.appetite default off; while off every function answers not_found. The appetite is stated
-- once in settings and per scope in pmo_risk_appetite; reserves are drawn down only with a reason and an audit row.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_risk_appetite (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('organization', 'portfolio', 'programme', 'project')),
  scope_ref text NOT NULL CHECK (char_length(btrim(scope_ref)) BETWEEN 1 AND 80),
  category text NOT NULL DEFAULT 'overall'
    CHECK (category IN ('overall', 'financial', 'schedule', 'safety', 'quality', 'compliance', 'reputation')),
  appetite_level text NOT NULL DEFAULT 'moderate'
    CHECK (appetite_level IN ('averse', 'minimal', 'cautious', 'moderate', 'open', 'hungry')),
  statement_en text, statement_ar text,
  max_exposure_amount numeric(18,2) CHECK (max_exposure_amount IS NULL OR max_exposure_amount >= 0),
  max_single_risk_amount numeric(18,2) CHECK (max_single_risk_amount IS NULL OR max_single_risk_amount >= 0),
  max_critical_risks integer CHECK (max_critical_risks IS NULL OR max_critical_risks >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  approved_by uuid REFERENCES public.users(id),
  approved_at timestamptz,
  review_date date,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_risk_appetite_live_idx ON public.pmo_risk_appetite (scope_kind, scope_ref, category) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_risk_reserves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('portfolio', 'programme', 'project')),
  scope_ref text NOT NULL CHECK (char_length(btrim(scope_ref)) BETWEEN 1 AND 80),
  reserve_kind text NOT NULL CHECK (reserve_kind IN ('contingency', 'management')),
  basis_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (basis_amount >= 0),
  reserve_pct numeric(8,2) CHECK (reserve_pct IS NULL OR reserve_pct >= 0),
  allocated_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0),
  drawn_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (drawn_amount >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  owner_id uuid REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'released')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (drawn_amount <= allocated_amount)
);
CREATE UNIQUE INDEX pmo_risk_reserves_live_idx ON public.pmo_risk_reserves (scope_kind, scope_ref, reserve_kind) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_risk_reserve_draws (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reserve_id uuid NOT NULL REFERENCES public.pmo_risk_reserves(id),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  risk_ref text,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  drawn_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pmo_risk_appetite ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_risk_appetite FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_risk_appetite FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_risk_appetite FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_risk_reserves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_risk_reserves FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_risk_reserves FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_risk_reserves FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_risk_reserve_draws ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_risk_reserve_draws FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_risk_reserve_draws FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_risk_reserve_draws FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.risk.appetite', '{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb, 'Risk appetite and reserve. Off by default; changed only through admin_set_pmo_risk_appetite_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.risk.appetite';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.pmo_risk_appetite_settings(),
    'version', public.settings_etag('pmo.risk.appetite'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.risk.appetite'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_risk_appetite_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.risk.appetite', '{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb, 'Risk appetite and reserve. Off by default; changed only through admin_set_pmo_risk_appetite_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.risk.appetite' FOR UPDATE;
  cur := public.pmo_risk_appetite_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.risk.appetite') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.risk.appetite';
  PERFORM public.log_audit_write('pmo_risk_appetite_settings_update', 'setting', 'pmo.risk.appetite', cur, nxt, btrim(p_reason));
  RETURN public.pmo_risk_appetite_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.pmo_risk_appetite_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- Expected monetary value of a risk list [{probability_pct, impact_amount}], and the reserve it implies.
CREATE OR REPLACE FUNCTION public.pmo_risk_emv(p_risks jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT round(coalesce(sum((e ->> 'probability_pct')::numeric / 100.0 * (e ->> 'impact_amount')::numeric), 0), 2)
    FROM jsonb_array_elements(coalesce(p_risks, '[]'::jsonb)) e
$$;

CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.pmo_risk_appetite_gate();
  RETURN jsonb_build_object('settings', public.pmo_risk_appetite_settings(),
    'appetite', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.scope_kind, x.scope_ref, x.category) FROM (
      SELECT id, scope_kind, scope_ref, category, appetite_level, statement_en, statement_ar, max_exposure_amount,
             max_single_risk_amount, max_critical_risks, currency, approved_by, approved_at, review_date, version
        FROM public.pmo_risk_appetite WHERE removed_at IS NULL) x), '[]'::jsonb),
    'reserves', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'scope_kind', r.scope_kind, 'scope_ref', r.scope_ref, 'reserve_kind', r.reserve_kind,
        'basis_amount', r.basis_amount, 'reserve_pct', r.reserve_pct, 'allocated_amount', r.allocated_amount,
        'drawn_amount', r.drawn_amount, 'remaining_amount', r.allocated_amount - r.drawn_amount,
        'currency', r.currency, 'owner_id', r.owner_id, 'status', r.status, 'version', r.version,
        'draws', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.created_at) FROM (
            SELECT id, amount, risk_ref, reason, drawn_by, created_at
              FROM public.pmo_risk_reserve_draws WHERE reserve_id = r.id) d), '[]'::jsonb))
        ORDER BY r.scope_kind, r.scope_ref, r.reserve_kind)
      FROM public.pmo_risk_reserves r WHERE r.removed_at IS NULL), '[]'::jsonb));
END $$;

-- Is the current exposure inside appetite, and is the reserve adequate against the EMV of the open risks?
CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_check(p_scope_kind text, p_scope_ref text,
  p_exposure_amount numeric, p_critical_risks integer, p_risks jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.pmo_risk_appetite%ROWTYPE; st jsonb := public.pmo_risk_appetite_settings();
        emv numeric := public.pmo_risk_emv(p_risks); reserve numeric; max_exp numeric; max_crit int;
BEGIN
  PERFORM public.pmo_risk_appetite_gate();
  SELECT * INTO a FROM public.pmo_risk_appetite
   WHERE removed_at IS NULL AND scope_kind = p_scope_kind AND scope_ref = p_scope_ref AND category = 'overall';
  max_exp := coalesce(a.max_exposure_amount, nullif((st ->> 'max_exposure_amount')::numeric, 0));
  max_crit := coalesce(a.max_critical_risks, nullif((st ->> 'max_critical_risks')::int, 0));
  SELECT coalesce(sum(allocated_amount - drawn_amount), 0) INTO reserve FROM public.pmo_risk_reserves
   WHERE removed_at IS NULL AND status = 'open' AND scope_kind = p_scope_kind AND scope_ref = p_scope_ref;
  RETURN jsonb_build_object(
    'appetite_level', coalesce(a.appetite_level, 'moderate'),
    'within_appetite', (max_exp IS NULL OR coalesce(p_exposure_amount, 0) <= max_exp)
                       AND (max_crit IS NULL OR coalesce(p_critical_risks, 0) <= max_crit),
    'max_exposure_amount', max_exp, 'exposure_amount', p_exposure_amount,
    'max_critical_risks', max_crit, 'critical_risks', p_critical_risks,
    'expected_monetary_value', emv, 'reserve_remaining', reserve,
    'reserve_adequate', reserve >= emv,
    'reserve_shortfall', greatest(emv - reserve, 0));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); nid uuid; ver int; r public.pmo_risk_reserves%ROWTYPE; amt numeric;
BEGIN
  PERFORM public.pmo_risk_appetite_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind = 'appetite' THEN
    INSERT INTO public.pmo_risk_appetite (scope_kind, scope_ref, category, appetite_level, statement_en, statement_ar,
        max_exposure_amount, max_single_risk_amount, max_critical_risks, currency, approved_by, approved_at,
        review_date, created_by, updated_by)
    VALUES (p_body ->> 'scope_kind', p_body ->> 'scope_ref', coalesce(p_body ->> 'category', 'overall'),
        coalesce(p_body ->> 'appetite_level', 'moderate'), nullif(p_body ->> 'statement_en', ''),
        nullif(p_body ->> 'statement_ar', ''), nullif(p_body ->> 'max_exposure_amount', '')::numeric,
        nullif(p_body ->> 'max_single_risk_amount', '')::numeric, nullif(p_body ->> 'max_critical_risks', '')::int,
        coalesce(p_body ->> 'currency', 'USD'), nullif(p_body ->> 'approved_by', '')::uuid,
        nullif(p_body ->> 'approved_at', '')::timestamptz, nullif(p_body ->> 'review_date', '')::date, actor, actor)
    ON CONFLICT (scope_kind, scope_ref, category) WHERE removed_at IS NULL DO UPDATE SET
        appetite_level = EXCLUDED.appetite_level, statement_en = EXCLUDED.statement_en,
        statement_ar = EXCLUDED.statement_ar, max_exposure_amount = EXCLUDED.max_exposure_amount,
        max_single_risk_amount = EXCLUDED.max_single_risk_amount, max_critical_risks = EXCLUDED.max_critical_risks,
        currency = EXCLUDED.currency, approved_by = EXCLUDED.approved_by, approved_at = EXCLUDED.approved_at,
        review_date = EXCLUDED.review_date,
        version = public.pmo_risk_appetite.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'reserve' THEN
    INSERT INTO public.pmo_risk_reserves (scope_kind, scope_ref, reserve_kind, basis_amount, reserve_pct,
        allocated_amount, currency, owner_id, status, created_by, updated_by)
    VALUES (p_body ->> 'scope_kind', p_body ->> 'scope_ref', p_body ->> 'reserve_kind',
        coalesce((p_body ->> 'basis_amount')::numeric, 0), nullif(p_body ->> 'reserve_pct', '')::numeric,
        coalesce(nullif(p_body ->> 'allocated_amount', '')::numeric,
                 coalesce((p_body ->> 'basis_amount')::numeric, 0) * coalesce((p_body ->> 'reserve_pct')::numeric, 0) / 100),
        coalesce(p_body ->> 'currency', 'USD'), nullif(p_body ->> 'owner_id', '')::uuid,
        coalesce(p_body ->> 'status', 'open'), actor, actor)
    ON CONFLICT (scope_kind, scope_ref, reserve_kind) WHERE removed_at IS NULL DO UPDATE SET
        basis_amount = EXCLUDED.basis_amount, reserve_pct = EXCLUDED.reserve_pct,
        allocated_amount = EXCLUDED.allocated_amount, currency = EXCLUDED.currency,
        owner_id = EXCLUDED.owner_id, status = EXCLUDED.status,
        version = public.pmo_risk_reserves.version + 1, updated_by = actor, updated_at = now()
    RETURNING id, version INTO nid, ver;
  ELSIF p_kind = 'reserve_draw' THEN
    SELECT * INTO r FROM public.pmo_risk_reserves
     WHERE scope_kind = p_body ->> 'scope_kind' AND scope_ref = p_body ->> 'scope_ref'
       AND reserve_kind = p_body ->> 'reserve_kind' AND removed_at IS NULL AND status = 'open' FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    amt := (p_body ->> 'amount')::numeric;
    IF amt IS NULL OR amt <= 0 OR r.drawn_amount + amt > r.allocated_amount THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/amount', 'out_of_range', 'A draw is positive and never exceeds the remaining reserve.')));
    END IF;
    INSERT INTO public.pmo_risk_reserve_draws (reserve_id, amount, risk_ref, reason, drawn_by)
    VALUES (r.id, amt, nullif(p_body ->> 'risk_ref', ''), btrim(p_reason), actor) RETURNING id INTO nid;
    UPDATE public.pmo_risk_reserves SET drawn_amount = drawn_amount + amt,
        version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = r.id RETURNING version INTO ver;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid', 'appetite, reserve or reserve_draw.')));
  END IF;
  PERFORM public.log_audit_write('pmo_risk_' || p_kind || '_save', 'pmo_risk_appetite', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'version', ver);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_risk_appetite, public.pmo_risk_reserves, public.pmo_risk_reserve_draws TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_risk_appetite, public.pmo_risk_reserves, public.pmo_risk_reserve_draws TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_risk_appetite_settings()', 'pmo_risk_appetite_settings_state()', 'admin_set_pmo_risk_appetite_settings(jsonb,text,integer)', 'pmo_risk_appetite_gate()', 'pmo_risk_emv(jsonb)', 'pmo_risk_appetite_json()', 'pmo_risk_appetite_check(text,text,numeric,integer,jsonb)', 'pmo_risk_appetite_save(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_risk_appetite_settings_state(), public.admin_set_pmo_risk_appetite_settings(jsonb,text,integer), public.pmo_risk_appetite_json(), public.pmo_risk_appetite_check(text,text,numeric,integer,jsonb), public.pmo_risk_appetite_save(text,jsonb,text) TO pmis_app;
    REVOKE ALL ON public.pmo_risk_appetite, public.pmo_risk_reserves, public.pmo_risk_reserve_draws FROM pmis_app;
  END IF;
END $$;


-- Data reset coverage (0152): the new tables are classified delete/sites in data_reset_plan()
-- and placed in the delete order of data_reset_core() (children before parents, before the sites).
-- Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_risk_reserve_draws''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_risk_reserve_draws'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_risk_reserves'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_risk_appetite'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_risk_reserve_draws''' IN def) = 0 THEN
    IF position('''baseline_entries''' IN def) > 0 THEN
      EXECUTE replace(def, '''baseline_entries''', '''pmo_risk_reserve_draws'', ''pmo_risk_reserves'', ''pmo_risk_appetite'', ''baseline_entries''');
    ELSE
      RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found';
    END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_risk_appetite_reserve_applied', 'workflow', NULL, jsonb_build_object('migration', 9924, 'note', 'Risk appetite and contingency/management reserve with EMV adequacy, off by default.'),
        'Global-comparison gaps (migration 9924): Risk appetite and contingency/management reserve with EMV adequacy, off by default.');

