-- 9924_pmo_risk_appetite_reserve: risk appetite and contingency/management reserve.
-- Mirror: db/sql/9924_pmo_risk_appetite_reserve.sql (byte-identical). Additive only, stacked on 9794.
-- Settings pmo.risk.appetite default off; while off every function answers not_found. The appetite is stated
-- once in settings and per scope in pmo_risk_appetite; reserves are drawn down only with a reason and an audit row.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_risk_appetite (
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
CREATE UNIQUE INDEX IF NOT EXISTS pmo_risk_appetite_live_idx ON public.pmo_risk_appetite (scope_kind, scope_ref, category) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.pmo_risk_reserves (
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
CREATE UNIQUE INDEX IF NOT EXISTS pmo_risk_reserves_live_idx ON public.pmo_risk_reserves (scope_kind, scope_ref, reserve_kind) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.pmo_risk_reserve_draws (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reserve_id uuid NOT NULL REFERENCES public.pmo_risk_reserves(id),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  risk_ref text,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  drawn_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- RLS: forced, with a read policy for the definer/reset roles only (the app
-- role holds no grant and no policy, so it reads nothing even if a blanket
-- grant returns). Policy/trigger creation is idempotent (drop-if-exists).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_risk_appetite', 'pmo_risk_reserves', 'pmo_risk_reserve_draws'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON public.%I', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY rls_select ON public.%I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t);
    ELSE
      EXECUTE format('CREATE POLICY rls_select ON public.%I FOR SELECT TO pmis_definer USING (true)', t);
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS a_wf_backstop ON public.%I', t);
    EXECUTE format('CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.wf_backstop()', t);
  END LOOP;
END $$;


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.risk.appetite', '{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb, 'Risk appetite and reserve. Off by default; changed only through admin_set_pmo_risk_appetite_settings.', now())
ON CONFLICT (key) DO NOTHING;

-- Central settings registry (9639): pmo.risk.appetite declared once with its complete seed default
-- (off by default), global scope, editor labels (ar + en), owner door, screen and consumers, so the
-- completeness check is empty. No default value changes.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.risk.appetite', 'pmo', 'object', '{"enabled":false,"currency":"USD","appetite_statement":"","max_exposure_amount":0,"max_single_risk_amount":0,"max_critical_risks":0,"reserve_method":"expected_monetary_value","contingency_pct":10,"management_reserve_pct":5,"review_cadence_days":30}'::jsonb, 'admin_set_pmo_risk_appetite_settings', '/pmo/risks', 'Risk appetite and reserve (migration 9924). Off by default; changed only through admin_set_pmo_risk_appetite_settings.',
   'settings registry PMO risk appetite key (9924): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","currency","appetite_statement","max_exposure_amount","max_single_risk_amount","max_critical_risks","reserve_method","contingency_pct","management_reserve_pct","review_cadence_days"]}'::jsonb, '{"control":"json","section":"screens/pmo-risk","label_en":"Risk appetite and reserve","label_ar":"شهية المخاطر والاحتياطي","order":103}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/risks","en":"Cross-project risk page (appetite and reserve card)","ar":"صفحة المخاطر عبر المشاريع (بطاقة الشهية والاحتياطي)"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.risk.appetite';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

-- Settings/appetite read permission: risks view (or edit), or admin.settings
-- view/edit, or a global admin. A signed-in actor with none of these reads
-- no appetite/PLC settings and no appetite/reserve rows.
CREATE OR REPLACE FUNCTION public.pmo_risk_settings_reader() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL
     AND (public.pmo_risk_global_admin()
          OR public.app_actor_is_admin('admin.settings', 'view')
          OR public.app_actor_is_admin('admin.settings', 'edit')
          OR public.app_has_permission(public.app_actor(), 'risks', 'view'::"PermissionAction")
          OR public.app_has_permission(public.app_actor(), 'risks', 'edit'::"PermissionAction"))
$$;

CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.pmo_risk_settings_reader() THEN
    RAISE EXCEPTION 'pmo risk appetite settings: risks or admin.settings permission required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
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
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.risk.appetite', '{"enabled": false, "currency": "USD", "appetite_statement": "", "max_exposure_amount": 0, "max_single_risk_amount": 0, "max_critical_risks": 0, "reserve_method": "expected_monetary_value", "contingency_pct": 10, "management_reserve_pct": 5, "review_cadence_days": 30}'::jsonb, 'Risk appetite and reserve. Off by default; changed only through admin_set_pmo_risk_appetite_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.risk.appetite' FOR UPDATE;
  cur := public.pmo_risk_appetite_settings();
  -- A partial body merges over the STORED settings, never back over the
  -- defaults: omitting a key keeps its stored value.
  nxt := cur || p_body;
  -- Strict types and ranges on the merged document (a string amount, a
  -- fractional count, a negative cap or an unknown method refuse).
  IF jsonb_typeof(nxt -> 'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(nxt -> 'currency') IS DISTINCT FROM 'string'
     OR (nxt ->> 'currency') !~ '^[A-Z]{3}$'
     OR jsonb_typeof(nxt -> 'appetite_statement') IS DISTINCT FROM 'string'
     OR char_length(nxt ->> 'appetite_statement') > 2000
     OR (CASE WHEN jsonb_typeof(nxt -> 'max_exposure_amount') = 'number'
             THEN (nxt ->> 'max_exposure_amount')::numeric NOT BETWEEN 0 AND 9999999999999999 ELSE true END)
     OR (CASE WHEN jsonb_typeof(nxt -> 'max_single_risk_amount') = 'number'
             THEN (nxt ->> 'max_single_risk_amount')::numeric NOT BETWEEN 0 AND 9999999999999999 ELSE true END)
     OR (CASE WHEN jsonb_typeof(nxt -> 'max_critical_risks') = 'number'
             THEN (nxt ->> 'max_critical_risks')::numeric <> trunc((nxt ->> 'max_critical_risks')::numeric)
               OR (nxt ->> 'max_critical_risks')::numeric NOT BETWEEN 0 AND 100000 ELSE true END)
     OR (nxt ->> 'reserve_method') IS DISTINCT FROM 'expected_monetary_value'
     OR (CASE WHEN jsonb_typeof(nxt -> 'contingency_pct') = 'number'
             THEN (nxt ->> 'contingency_pct')::numeric NOT BETWEEN 0 AND 100 ELSE true END)
     OR (CASE WHEN jsonb_typeof(nxt -> 'management_reserve_pct') = 'number'
             THEN (nxt ->> 'management_reserve_pct')::numeric NOT BETWEEN 0 AND 100 ELSE true END)
     OR (CASE WHEN jsonb_typeof(nxt -> 'review_cadence_days') = 'number'
             THEN (nxt ->> 'review_cadence_days')::numeric <> trunc((nxt ->> 'review_cadence_days')::numeric)
               OR (nxt ->> 'review_cadence_days')::numeric NOT BETWEEN 1 AND 365 ELSE true END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid',
        'enabled boolean; currency AAA; statement up to 2000 chars; amounts numbers >= 0; max_critical_risks a whole number >= 0; reserve_method expected_monetary_value; percentages 0-100; review_cadence_days a whole number 1-365.')));
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.risk.appetite') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.risk.appetite';
  PERFORM public.log_audit_write('pmo_risk_appetite_settings_update', 'setting', 'pmo.risk.appetite', cur, nxt, btrim(p_reason));
  RETURN public.pmo_risk_appetite_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.pmo_risk_settings_reader() THEN
    RAISE EXCEPTION 'pmo risk appetite: risks or admin.settings permission required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((public.pmo_risk_appetite_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- Expected monetary value of a risk list [{probability_pct, impact_amount,
-- currency?}]. Inputs are validated, never coerced past recognition: the
-- list is an array of objects, probability_pct a number 0-100,
-- impact_amount a number >= 0, and every stated currency the same AAA code
-- (amounts in different currencies are never summed together).
CREATE OR REPLACE FUNCTION public.pmo_risk_emv(p_risks jsonb) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE total numeric;
BEGIN
  IF p_risks IS NULL OR jsonb_typeof(p_risks) <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_risks) e
                 WHERE jsonb_typeof(e) <> 'object'
                    OR CASE WHEN jsonb_typeof(e -> 'probability_pct') = 'number'
                            THEN (e ->> 'probability_pct')::numeric NOT BETWEEN 0 AND 100 ELSE true END
                    OR CASE WHEN jsonb_typeof(e -> 'impact_amount') = 'number'
                            THEN (e ->> 'impact_amount')::numeric NOT BETWEEN 0 AND 9999999999999999 ELSE true END
                    OR (e ? 'currency' AND (jsonb_typeof(e -> 'currency') IS DISTINCT FROM 'string'
                        OR (e ->> 'currency') !~ '^[A-Z]{3}$')))
     OR (SELECT count(DISTINCT e ->> 'currency') FROM jsonb_array_elements(p_risks) e WHERE e ? 'currency') > 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/risks', 'invalid',
        'Each risk carries probability_pct (number 0-100), impact_amount (number >= 0) and at most one shared currency; mixed currencies never sum.')));
  END IF;
  SELECT round(coalesce(sum((e ->> 'probability_pct')::numeric / 100.0 * (e ->> 'impact_amount')::numeric), 0), 2)
    INTO total FROM jsonb_array_elements(p_risks) e;
  RETURN total;
END $$;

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
-- Every cap is actually checked: total exposure, critical count AND the
-- largest single risk against max_single_risk_amount. Money is compared in
-- one currency only: the appetite currency (row, else settings); reserves
-- in other currencies are reported separately per currency and never summed
-- into the adequacy figure, and risks stated in another currency refuse.
CREATE OR REPLACE FUNCTION public.pmo_risk_appetite_check(p_scope_kind text, p_scope_ref text,
  p_exposure_amount numeric, p_critical_risks integer, p_risks jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.pmo_risk_appetite%ROWTYPE; st jsonb := public.pmo_risk_appetite_settings();
        emv numeric; reserve numeric; reserve_by_currency jsonb;
        max_exp numeric; max_single numeric; max_crit int; cur text;
        largest_single numeric; risk_currency text;
BEGIN
  PERFORM public.pmo_risk_appetite_gate();
  IF p_scope_kind IS NULL OR p_scope_kind NOT IN ('organization', 'portfolio', 'programme', 'project')
     OR coalesce(btrim(p_scope_ref), '') = ''
     OR p_exposure_amount IS NULL OR p_exposure_amount < 0
     OR p_critical_risks IS NULL OR p_critical_risks < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/appetite_check', 'invalid',
        'scope_kind/scope_ref are required and exposure/critical counts are numbers >= 0.')));
  END IF;
  emv := public.pmo_risk_emv(p_risks);
  SELECT * INTO a FROM public.pmo_risk_appetite
   WHERE removed_at IS NULL AND scope_kind = p_scope_kind AND scope_ref = p_scope_ref AND category = 'overall';
  cur := coalesce(a.currency, st ->> 'currency', 'USD');
  SELECT max(e ->> 'currency') INTO risk_currency
    FROM jsonb_array_elements(coalesce(p_risks, '[]'::jsonb)) e WHERE e ? 'currency';
  IF risk_currency IS NOT NULL AND risk_currency <> cur THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/risks', 'invalid',
        'Risks stated in ' || risk_currency || ' are not compared against appetite in ' || cur || '; convert or restate them first.')));
  END IF;
  max_exp := coalesce(a.max_exposure_amount, nullif((st ->> 'max_exposure_amount')::numeric, 0));
  max_single := coalesce(a.max_single_risk_amount, nullif((st ->> 'max_single_risk_amount')::numeric, 0));
  max_crit := coalesce(a.max_critical_risks, nullif((st ->> 'max_critical_risks')::int, 0));
  SELECT coalesce(max((e ->> 'impact_amount')::numeric), 0) INTO largest_single
    FROM jsonb_array_elements(coalesce(p_risks, '[]'::jsonb)) e;
  SELECT coalesce(sum(allocated_amount - drawn_amount), 0) INTO reserve FROM public.pmo_risk_reserves
   WHERE removed_at IS NULL AND status = 'open' AND scope_kind = p_scope_kind AND scope_ref = p_scope_ref
     AND currency = cur;
  SELECT coalesce(jsonb_object_agg(currency, remaining), '{}'::jsonb) INTO reserve_by_currency
    FROM (SELECT currency, sum(allocated_amount - drawn_amount) AS remaining
            FROM public.pmo_risk_reserves
           WHERE removed_at IS NULL AND status = 'open'
             AND scope_kind = p_scope_kind AND scope_ref = p_scope_ref
           GROUP BY currency) x;
  RETURN jsonb_build_object(
    'appetite_level', coalesce(a.appetite_level, 'moderate'),
    'currency', cur,
    'within_appetite', p_exposure_amount <= coalesce(max_exp, p_exposure_amount)
                       AND p_critical_risks <= coalesce(max_crit, p_critical_risks)
                       AND largest_single <= coalesce(max_single, largest_single),
    'max_exposure_amount', max_exp, 'exposure_amount', p_exposure_amount,
    'max_single_risk_amount', max_single, 'largest_single_risk_amount', largest_single,
    'max_critical_risks', max_crit, 'critical_risks', p_critical_risks,
    'expected_monetary_value', emv, 'reserve_remaining', reserve,
    'reserve_by_currency', reserve_by_currency,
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
  -- Strict body validation before any cast: known kind, scope and enums,
  -- AAA currency, amounts as non-negative numbers (never silent coercion).
  IF p_kind IS NULL OR p_kind NOT IN ('appetite', 'reserve', 'reserve_draw')
     OR p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR coalesce(btrim(p_body ->> 'scope_ref'), '') = ''
     OR (p_kind = 'appetite' AND (p_body ->> 'scope_kind') NOT IN ('organization', 'portfolio', 'programme', 'project'))
     OR (p_kind <> 'appetite' AND (p_body ->> 'scope_kind') NOT IN ('portfolio', 'programme', 'project'))
     OR (p_kind = 'appetite' AND coalesce(p_body ->> 'category', 'overall')
           NOT IN ('overall', 'financial', 'schedule', 'safety', 'quality', 'compliance', 'reputation'))
     OR (p_kind = 'appetite' AND coalesce(p_body ->> 'appetite_level', 'moderate')
           NOT IN ('averse', 'minimal', 'cautious', 'moderate', 'open', 'hungry'))
     OR (p_kind <> 'appetite' AND (p_body ->> 'reserve_kind') NOT IN ('contingency', 'management'))
     OR (p_body ? 'currency' AND coalesce(p_body ->> 'currency', '') !~ '^[A-Z]{3}$')
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body) e
                 WHERE e.key IN ('max_exposure_amount', 'max_single_risk_amount', 'basis_amount',
                                 'reserve_pct', 'allocated_amount', 'amount')
                   AND CASE WHEN jsonb_typeof(e.value) = 'number'
                            THEN (e.value #>> '{}')::numeric < 0 ELSE true END)
     OR (p_body ? 'max_critical_risks'
         AND CASE WHEN jsonb_typeof(p_body -> 'max_critical_risks') = 'number'
                  THEN (p_body ->> 'max_critical_risks')::numeric <> trunc((p_body ->> 'max_critical_risks')::numeric)
                    OR (p_body ->> 'max_critical_risks')::numeric < 0 ELSE true END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/record', 'invalid',
        'Known kind/scope/enums, an AAA currency and non-negative numeric amounts are required.')));
  END IF;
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
    SELECT * INTO r FROM public.pmo_risk_reserves
     WHERE scope_kind = p_body ->> 'scope_kind' AND scope_ref = p_body ->> 'scope_ref'
       AND reserve_kind = p_body ->> 'reserve_kind' AND removed_at IS NULL FOR UPDATE;
    IF FOUND AND r.currency <> coalesce(p_body ->> 'currency', 'USD') AND r.drawn_amount > 0 THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
        'A reserve with draws keeps its currency; amounts in different currencies are never mixed.'));
    END IF;
    IF FOUND AND coalesce(nullif(p_body ->> 'allocated_amount', '')::numeric,
                 coalesce((p_body ->> 'basis_amount')::numeric, 0) * coalesce((p_body ->> 'reserve_pct')::numeric, 0) / 100)
                 < r.drawn_amount THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/allocated_amount', 'out_of_range', 'Allocated never drops below the drawn amount.')));
    END IF;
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
  FOREACH f IN ARRAY ARRAY['pmo_risk_appetite_settings()', 'pmo_risk_settings_reader()', 'pmo_risk_appetite_settings_state()', 'admin_set_pmo_risk_appetite_settings(jsonb,text,integer)', 'pmo_risk_appetite_gate()', 'pmo_risk_emv(jsonb)', 'pmo_risk_appetite_json()', 'pmo_risk_appetite_check(text,text,numeric,integer,jsonb)', 'pmo_risk_appetite_save(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_risk_appetite_settings_state(), public.admin_set_pmo_risk_appetite_settings(jsonb,text,integer), public.pmo_risk_appetite_json(), public.pmo_risk_appetite_check(text,text,numeric,integer,jsonb), public.pmo_risk_appetite_save(text,jsonb,text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.pmo_risk_appetite, public.pmo_risk_reserves, public.pmo_risk_reserve_draws FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app')) THEN
    EXECUTE 'REVOKE ALL ON public.pmo_risk_appetite, public.pmo_risk_reserves, public.pmo_risk_reserve_draws FROM '
      || (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app'));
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
-- data_reset_core has two overloads and only the one with the table list carries the anchor
-- (0851 pattern): patch that one, never raise on the wrapper overload.
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_risk_reserve_draws''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''pmo_risk_reserve_draws'', ''pmo_risk_reserves'', ''pmo_risk_appetite'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries delete-order anchor was not found'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'pmo_risk_appetite_reserve_applied', 'workflow', NULL, jsonb_build_object('migration', 9924, 'note', 'Risk appetite and contingency/management reserve with EMV adequacy, off by default.'),
        'Global-comparison gaps (migration 9924): Risk appetite and contingency/management reserve with EMV adequacy, off by default.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'pmo_risk_appetite_reserve_applied');


-- ---------------------------------------------------------------------------
-- PLC risk writing doors (PLC-023, PLC-025, PLC-078, PLC-129, PLC-132):
-- stored door settings, the PLC risk link, gate exceptions and one
-- idempotent event per transition, in this carrier (#3869) and this
-- migration (9924) — no new migration number is claimed. The rules in
-- plc-risk.ts / plc-risk-doors.ts decide in preview; these functions are
-- the writing doors behind the same names and re-check everything at
-- apply time: signed-in actor, current risks regions (passed by the API
-- from the caller's current permission, never from a snapshot), stored
-- settings switch, optimistic row version, context consistency (one
-- project, one PLC version, one stage, optional WBS package), owner
-- always present, safety/technical-acceptance never excepted, residual
-- critical never closes, resolver never verifies. AI/Ask and external
-- actors have no writing door here; no door writes outside the system.
-- PLC template/version stays #3916, WBS #3873, notification sending
-- #3889 (contract event only), finance #3914, change/closure #3915.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.plc_risk_links (
  risk_id text PRIMARY KEY CHECK (char_length(btrim(risk_id)) BETWEEN 1 AND 200),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 500),
  project_id text NOT NULL CHECK (char_length(btrim(project_id)) BETWEEN 1 AND 200),
  plc_version_id text NOT NULL CHECK (char_length(btrim(plc_version_id)) BETWEEN 1 AND 200),
  stage_id text NOT NULL CHECK (char_length(btrim(stage_id)) BETWEEN 1 AND 200),
  wbs_package_id text CHECK (wbs_package_id IS NULL OR char_length(btrim(wbs_package_id)) BETWEEN 1 AND 200),
  probability integer NOT NULL CHECK (probability BETWEEN 1 AND 5),
  impact integer NOT NULL CHECK (impact BETWEEN 1 AND 5),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'realised', 'closed')),
  owner_id text NOT NULL CHECK (char_length(btrim(owner_id)) BETWEEN 1 AND 200),
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version > 0),
  content_version integer NOT NULL DEFAULT 1 CHECK (content_version > 0),
  realised_issue_id text CHECK (realised_issue_id IS NULL OR char_length(btrim(realised_issue_id)) BETWEEN 1 AND 200),
  issue_owner_id text, issue_due_date date, realised_at date, evidence_ref text,
  issue_status text CHECK (issue_status IS NULL OR issue_status IN ('open', 'resolved', 'closed')),
  resolved_by text, resolved_at date, verified_by text, verified_at date,
  verification_evidence_ref text,
  register_entity_id uuid,
  register_record_id uuid REFERENCES public.register_records(id) ON DELETE RESTRICT,
  register_bound_at timestamptz, register_bound_by uuid REFERENCES public.users(id),
  CHECK ((register_entity_id IS NULL) = (register_record_id IS NULL)),
  residual_probability integer CHECK (residual_probability IS NULL OR residual_probability BETWEEN 1 AND 5),
  residual_impact integer CHECK (residual_impact IS NULL OR residual_impact BETWEEN 1 AND 5),
  -- The region this link belongs to (stamped at save/bind from the body, the
  -- bound register record, the project site, or a single-region actor).
  -- NULL only for an all-regions link; a regional actor never sees/writes it.
  region_id integer,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'realised') = (realised_issue_id IS NOT NULL) OR status = 'closed')
);
CREATE INDEX IF NOT EXISTS plc_risk_links_context_idx ON public.plc_risk_links (project_id, plc_version_id, stage_id, status);
-- One PLC link per Risks register entity: the register stays the one
-- risk record, the PLC link only carries its life-cycle context.
CREATE UNIQUE INDEX IF NOT EXISTS plc_risk_links_register_entity_idx ON public.plc_risk_links (register_entity_id) WHERE register_entity_id IS NOT NULL;
ALTER TABLE public.plc_risk_links ADD COLUMN IF NOT EXISTS region_id integer;
CREATE INDEX IF NOT EXISTS plc_risk_links_region_idx ON public.plc_risk_links (region_id, status);
-- Backfill the region of pre-existing links from their bound register record
-- or their project site where either resolves (idempotent: only NULL rows).
UPDATE public.plc_risk_links l SET region_id = rr.region_id
  FROM public.register_records rr
 WHERE l.region_id IS NULL AND l.register_entity_id = rr.entity_id
   AND rr.register_key = 'risks' AND rr.is_current AND rr.region_id IS NOT NULL;
UPDATE public.plc_risk_links l SET region_id = st.region_id
  FROM public.sites st
 WHERE l.region_id IS NULL AND (st.id::text = l.project_id OR st.project_id::text = l.project_id)
   AND st.region_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.plc_risk_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_id text NOT NULL REFERENCES public.plc_risk_links(risk_id),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  scope text NOT NULL CHECK (char_length(btrim(scope)) BETWEEN 1 AND 500),
  owner_id text NOT NULL CHECK (char_length(btrim(owner_id)) BETWEEN 1 AND 200),
  expires_at date NOT NULL,
  category text NOT NULL CHECK (category IN ('schedule', 'cost', 'scope', 'quality')),
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plc_risk_exceptions_risk_idx ON public.plc_risk_exceptions (risk_id, expires_at);

CREATE TABLE IF NOT EXISTS public.plc_risk_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(btrim(idempotency_key)) BETWEEN 1 AND 500),
  risk_id text NOT NULL REFERENCES public.plc_risk_links(risk_id),
  event_kind text NOT NULL CHECK (event_kind IN ('link_saved', 'register_bound', 'realised', 'closed_by_verification', 'exception_saved')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now()
);

-- RLS, forced and region/actor-scoped (never USING (true)): a row is
-- readable only by a signed-in actor whose current risks VIEW regions cover
-- the link's region (or its bound register record's / project site's
-- region), writable only inside their risks EDIT regions; a global admin
-- covers every region. The app role additionally holds no table grant
-- (app_grants), so the definer doors are the only path and they re-check
-- the same scope. Creation is idempotent (drop-if-exists first).
ALTER TABLE public.plc_risk_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plc_risk_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.plc_risk_links;
DROP POLICY IF EXISTS plc_risk_links_read ON public.plc_risk_links;
CREATE POLICY plc_risk_links_read ON public.plc_risk_links FOR SELECT USING (
  public.app_actor() IS NOT NULL AND (
    public.pmo_risk_global_admin()
    OR public.wf_actor_regions('risks', 'view'::"PermissionAction") IS NULL
    OR region_id = ANY (public.wf_actor_regions('risks', 'view'::"PermissionAction"))
    OR EXISTS (SELECT 1 FROM public.register_records rr
                WHERE rr.entity_id = register_entity_id AND rr.register_key = 'risks'
                  AND rr.is_current AND rr.state <> 'voided'
                  AND (rr.is_global OR rr.region_id = ANY (public.wf_actor_regions('risks', 'view'::"PermissionAction"))))
    OR EXISTS (SELECT 1 FROM public.sites st
                WHERE (st.id::text = plc_risk_links.project_id OR st.project_id::text = plc_risk_links.project_id)
                  AND st.region_id = ANY (public.wf_actor_regions('risks', 'view'::"PermissionAction")))));
DROP POLICY IF EXISTS plc_risk_links_write ON public.plc_risk_links;
CREATE POLICY plc_risk_links_write ON public.plc_risk_links FOR INSERT WITH CHECK (
  public.app_actor() IS NOT NULL AND (
    public.pmo_risk_global_admin()
    OR public.wf_actor_regions('risks', 'edit'::"PermissionAction") IS NULL
    OR region_id = ANY (public.wf_actor_regions('risks', 'edit'::"PermissionAction"))));
DROP POLICY IF EXISTS plc_risk_links_update ON public.plc_risk_links;
CREATE POLICY plc_risk_links_update ON public.plc_risk_links FOR UPDATE USING (
  public.app_actor() IS NOT NULL AND (
    public.pmo_risk_global_admin()
    OR public.wf_actor_regions('risks', 'edit'::"PermissionAction") IS NULL
    OR region_id = ANY (public.wf_actor_regions('risks', 'edit'::"PermissionAction"))
    OR EXISTS (SELECT 1 FROM public.register_records rr
                WHERE rr.entity_id = register_entity_id AND rr.register_key = 'risks'
                  AND rr.is_current AND rr.state <> 'voided'
                  AND (rr.is_global OR rr.region_id = ANY (public.wf_actor_regions('risks', 'edit'::"PermissionAction"))))))
  WITH CHECK (
  public.app_actor() IS NOT NULL AND (
    public.pmo_risk_global_admin()
    OR public.wf_actor_regions('risks', 'edit'::"PermissionAction") IS NULL
    OR region_id = ANY (public.wf_actor_regions('risks', 'edit'::"PermissionAction"))));
DROP POLICY IF EXISTS plc_risk_links_delete ON public.plc_risk_links;
CREATE POLICY plc_risk_links_delete ON public.plc_risk_links FOR DELETE USING (
  public.app_is_seeding() OR public.pmo_risk_global_admin());
DROP TRIGGER IF EXISTS a_wf_backstop ON public.plc_risk_links;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.plc_risk_links FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.plc_risk_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plc_risk_exceptions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.plc_risk_exceptions;
DROP POLICY IF EXISTS plc_risk_exceptions_read ON public.plc_risk_exceptions;
CREATE POLICY plc_risk_exceptions_read ON public.plc_risk_exceptions FOR SELECT USING (
  public.app_actor() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.plc_risk_links l WHERE l.risk_id = plc_risk_exceptions.risk_id AND (
      public.pmo_risk_global_admin()
      OR public.wf_actor_regions('risks', 'view'::"PermissionAction") IS NULL
      OR l.region_id = ANY (public.wf_actor_regions('risks', 'view'::"PermissionAction")))));
DROP POLICY IF EXISTS plc_risk_exceptions_write ON public.plc_risk_exceptions;
CREATE POLICY plc_risk_exceptions_write ON public.plc_risk_exceptions FOR INSERT WITH CHECK (
  public.app_actor() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.plc_risk_links l WHERE l.risk_id = plc_risk_exceptions.risk_id AND (
      public.pmo_risk_global_admin()
      OR public.wf_actor_regions('risks', 'edit'::"PermissionAction") IS NULL
      OR l.region_id = ANY (public.wf_actor_regions('risks', 'edit'::"PermissionAction")))));
DROP POLICY IF EXISTS plc_risk_exceptions_delete ON public.plc_risk_exceptions;
CREATE POLICY plc_risk_exceptions_delete ON public.plc_risk_exceptions FOR DELETE USING (
  public.app_is_seeding() OR public.pmo_risk_global_admin());
DROP TRIGGER IF EXISTS a_wf_backstop ON public.plc_risk_exceptions;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.plc_risk_exceptions FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.plc_risk_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plc_risk_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.plc_risk_events;
DROP POLICY IF EXISTS plc_risk_events_read ON public.plc_risk_events;
CREATE POLICY plc_risk_events_read ON public.plc_risk_events FOR SELECT USING (
  public.app_actor() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.plc_risk_links l WHERE l.risk_id = plc_risk_events.risk_id AND (
      public.pmo_risk_global_admin()
      OR public.wf_actor_regions('risks', 'view'::"PermissionAction") IS NULL
      OR l.region_id = ANY (public.wf_actor_regions('risks', 'view'::"PermissionAction")))));
DROP POLICY IF EXISTS plc_risk_events_write ON public.plc_risk_events;
CREATE POLICY plc_risk_events_write ON public.plc_risk_events FOR INSERT WITH CHECK (
  public.app_actor() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.plc_risk_links l WHERE l.risk_id = plc_risk_events.risk_id AND (
      public.pmo_risk_global_admin()
      OR public.wf_actor_regions('risks', 'edit'::"PermissionAction") IS NULL
      OR l.region_id = ANY (public.wf_actor_regions('risks', 'edit'::"PermissionAction")))));
DROP POLICY IF EXISTS plc_risk_events_delete ON public.plc_risk_events;
CREATE POLICY plc_risk_events_delete ON public.plc_risk_events FOR DELETE USING (
  public.app_is_seeding() OR public.pmo_risk_global_admin());
DROP TRIGGER IF EXISTS a_wf_backstop ON public.plc_risk_events;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.plc_risk_events FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.risk.plc', '{"gate_assessment_enabled": true, "realise_preview_enabled": true, "close_preview_enabled": true, "ai_proposal_enabled": false, "external_read_enabled": false, "export_enabled": false, "sensitive_export_enabled": false, "mobile_draft_enabled": true, "notification_emit_enabled": false, "initiation": {"enabled": true, "plan_required": true, "min_top_risks": 3, "require_within_appetite": true, "require_response_for_high": true, "review_cadence_days": 14, "ai_draft_enabled": false, "notify_on_blocked": true}}'::jsonb, 'PLC risk doors + initiation risk settings. AI, external-read, export, sensitive export and notification emit are off by default; changed only through admin_set_pmo_risk_plc_settings.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.risk.plc', 'pmo', 'object', '{"gate_assessment_enabled":true,"realise_preview_enabled":true,"close_preview_enabled":true,"ai_proposal_enabled":false,"external_read_enabled":false,"export_enabled":false,"sensitive_export_enabled":false,"mobile_draft_enabled":true,"notification_emit_enabled":false,"initiation":{"enabled":true,"plan_required":true,"min_top_risks":3,"require_within_appetite":true,"require_response_for_high":true,"review_cadence_days":14,"ai_draft_enabled":false,"notify_on_blocked":true}}'::jsonb, 'admin_set_pmo_risk_plc_settings', '/pmo/risks', 'PLC risk doors (migration 9924). AI, external-read, export, sensitive export and notification emit off by default; changed only through admin_set_pmo_risk_plc_settings.', 'settings registry PLC risk doors key (9924): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["gate_assessment_enabled","realise_preview_enabled","close_preview_enabled","ai_proposal_enabled","external_read_enabled","export_enabled","sensitive_export_enabled","mobile_draft_enabled","notification_emit_enabled","initiation"]}'::jsonb, '{"control":"json","section":"screens/pmo-risk","label_en":"PLC risk doors","label_ar":"أبواب مخاطر دورة حياة المشروع","order":104}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/risks","en":"Cross-project risk page (PLC risk doors card)","ar":"صفحة المخاطر عبر المشاريع (بطاقة أبواب مخاطر دورة الحياة)"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_risk_plc_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"gate_assessment_enabled": true, "realise_preview_enabled": true, "close_preview_enabled": true, "ai_proposal_enabled": false, "external_read_enabled": false, "export_enabled": false, "sensitive_export_enabled": false, "mobile_draft_enabled": true, "notification_emit_enabled": false, "initiation": {"enabled": true, "plan_required": true, "min_top_risks": 3, "require_within_appetite": true, "require_response_for_high": true, "review_cadence_days": 14, "ai_draft_enabled": false, "notify_on_blocked": true}}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.risk.plc';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v || jsonb_build_object('initiation',
    (d -> 'initiation') || coalesce(v -> 'initiation', '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_risk_plc_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.pmo_risk_settings_reader() THEN
    RAISE EXCEPTION 'pmo risk plc settings: risks or admin.settings permission required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('settings', public.pmo_risk_plc_settings(),
    'version', public.settings_etag('pmo.risk.plc'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.risk.plc'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_risk_plc_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; d jsonb := public.pmo_risk_plc_settings();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys(d)))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body) e
                 WHERE e.key <> 'initiation' AND jsonb_typeof(e.value) <> 'boolean')
     OR (p_body ? 'initiation' AND (jsonb_typeof(p_body -> 'initiation') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'initiation') x
                     WHERE x NOT IN (SELECT jsonb_object_keys(d -> 'initiation')))
         OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'initiation') e
                     WHERE jsonb_typeof(e.value) <> jsonb_typeof((d -> 'initiation') -> e.key))))
     OR (CASE WHEN jsonb_typeof(p_body -> 'initiation' -> 'min_top_risks') = 'number'
             THEN (p_body -> 'initiation' ->> 'min_top_risks')::numeric <> trunc((p_body -> 'initiation' ->> 'min_top_risks')::numeric)
               OR (p_body -> 'initiation' ->> 'min_top_risks')::numeric NOT BETWEEN 1 AND 25
             ELSE p_body -> 'initiation' ? 'min_top_risks' END)
     OR (CASE WHEN jsonb_typeof(p_body -> 'initiation' -> 'review_cadence_days') = 'number'
             THEN (p_body -> 'initiation' ->> 'review_cadence_days')::numeric <> trunc((p_body -> 'initiation' ->> 'review_cadence_days')::numeric)
               OR (p_body -> 'initiation' ->> 'review_cadence_days')::numeric NOT BETWEEN 1 AND 365
             ELSE p_body -> 'initiation' ? 'review_cadence_days' END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'PLC risk settings carry the nine known boolean switches plus the initiation object; unknown keys refuse.')));
  END IF;
  nxt := d || p_body || jsonb_build_object('initiation',
    (d -> 'initiation') || coalesce(p_body -> 'initiation', '{}'::jsonb));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.risk.plc', d, 'PLC risk doors + initiation risk settings. Changed only through admin_set_pmo_risk_plc_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.risk.plc' FOR UPDATE;
  cur := public.pmo_risk_plc_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.risk.plc') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.risk.plc';
  PERFORM public.log_audit_write('pmo_risk_plc_settings_update', 'setting', 'pmo.risk.plc', cur, nxt, btrim(p_reason));
  RETURN public.pmo_risk_plc_settings_state();
END $$;

-- Region scope for every PLC door: the passed regions are intersected with
-- the actor's CURRENT risks regions (view for reads, edit for writes) via
-- pmo_risk_effective_scope (9794); a global admin keeps the passed scope.
-- plc_risk_require keeps its signature for compatibility and now enforces
-- the view scope; plc_risk_scope is the door helper returning the effective
-- regions. A link is in scope when the effective scope is all regions, or
-- covers the link's stamped region, its bound register record's region
-- (global records count), or its project site's region. Outside scope
-- refuses as not_found, so existence never leaks across regions.
CREATE OR REPLACE FUNCTION public.plc_risk_scope(p_switch text, p_regions integer[], p_action text)
RETURNS integer[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff integer[];
BEGIN
  eff := public.pmo_risk_effective_scope(p_regions, p_action);
  IF NOT coalesce((public.pmo_risk_plc_settings() ->> p_switch)::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This PLC risk door is disabled in stored settings; an admin enables it first.'));
  END IF;
  RETURN eff;
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_require(p_switch text, p_regions integer[]) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.plc_risk_scope(p_switch, p_regions, 'view');
  RETURN public.app_actor();
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_link_in_scope(r public.plc_risk_links, p_eff integer[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_eff IS NULL
      OR r.region_id = ANY (p_eff)
      OR EXISTS (SELECT 1 FROM public.register_records rr
                  WHERE rr.entity_id = r.register_entity_id AND rr.register_key = 'risks'
                    AND rr.is_current AND rr.state <> 'voided'
                    AND (rr.is_global OR rr.region_id = ANY (p_eff)))
      OR EXISTS (SELECT 1 FROM public.sites st
                  WHERE (st.id::text = r.project_id OR st.project_id::text = r.project_id)
                    AND st.region_id = ANY (p_eff))
$$;

CREATE OR REPLACE FUNCTION public.plc_risk_require_link_scope(r public.plc_risk_links, p_eff integer[])
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.plc_risk_link_in_scope(r, p_eff) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail',
      'This PLC risk link is not available in your current risks regions.'));
  END IF;
END $$;

-- A strict YYYY-MM-DD date or NULL (never a cast error, never a NULL that
-- silently passes a comparison).
CREATE OR REPLACE FUNCTION public.plc_risk_date(p_text text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_text IS NULL OR p_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN NULL; END IF;
  RETURN p_text::date;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_link_json(r public.plc_risk_links) RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'risk_id', r.risk_id, 'title', r.title, 'project_id', r.project_id,
    'plc_version_id', r.plc_version_id, 'stage_id', r.stage_id, 'wbs_package_id', r.wbs_package_id,
    'probability', r.probability, 'impact', r.impact, 'score', r.probability * r.impact,
    'band', CASE WHEN r.probability * r.impact <= 4 THEN 'low' WHEN r.probability * r.impact <= 9 THEN 'medium'
                 WHEN r.probability * r.impact <= 16 THEN 'high' ELSE 'critical' END,
    'status', r.status, 'owner_id', r.owner_id, 'row_version', r.row_version,
    'content_version', r.content_version, 'realised_issue_id', r.realised_issue_id,
    'issue_status', r.issue_status, 'issue_owner_id', r.issue_owner_id, 'issue_due_date', r.issue_due_date,
    'realised_at', r.realised_at,
    'residual_band', CASE WHEN r.residual_probability IS NULL THEN NULL
      WHEN r.residual_probability * r.residual_impact <= 4 THEN 'low'
      WHEN r.residual_probability * r.residual_impact <= 9 THEN 'medium'
      WHEN r.residual_probability * r.residual_impact <= 16 THEN 'high' ELSE 'critical' END,
    'region_id', r.region_id,
    'register_entity_id', r.register_entity_id, 'register_record_id', r.register_record_id,
    'register_bound', r.register_entity_id IS NOT NULL, 'register_bound_at', r.register_bound_at,
    'residual_visible', true, 'context_visible', true)
$$;

CREATE OR REPLACE FUNCTION public.plc_risk_links_json(p_project_id text, p_regions integer[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff integer[] := public.plc_risk_scope('gate_assessment_enabled', p_regions, 'view');
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.plc_risk_link_json(x) || coalesce((
      SELECT jsonb_build_object('register_visible', true, 'register_code', v.risk_code,
        'register_status', v.status_norm, 'register_score', v.score, 'register_band', v.band,
        'register_current_record_id', v.record_id,
        'register_version_current', v.record_id = x.register_record_id,
        'register_site_ids', v.site_ids)
      FROM public.pmo_risk_visible(eff) v WHERE v.entity_id = x.register_entity_id),
      jsonb_build_object('register_visible', false))
      ORDER BY x.probability * x.impact DESC, x.risk_id)
    FROM public.plc_risk_links x
    WHERE (p_project_id IS NULL OR x.project_id = p_project_id)
      AND public.plc_risk_link_in_scope(x, eff)), '[]'::jsonb),
    'exceptions', coalesce((
    SELECT jsonb_agg(to_jsonb(e) ORDER BY e.expires_at)
    FROM (SELECT ex.id, ex.risk_id, ex.reason, ex.scope, ex.owner_id, ex.expires_at, ex.category
          FROM public.plc_risk_exceptions ex
          JOIN public.plc_risk_links l ON l.risk_id = ex.risk_id
          WHERE ex.expires_at >= current_date
            AND (p_project_id IS NULL OR l.project_id = p_project_id)
            AND public.plc_risk_link_in_scope(l, eff)) e), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_link_save(p_body jsonb, p_regions integer[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); eff integer[];
        r public.plc_risk_links%ROWTYPE;
        expected int := CASE WHEN (p_body ->> 'expected_row_version') ~ '^[0-9]+$'
                             THEN (p_body ->> 'expected_row_version')::int END;
        body_region int := CASE WHEN (p_body ->> 'region_id') ~ '^-?[0-9]+$'
                                THEN (p_body ->> 'region_id')::int END;
        new_region int;
BEGIN
  eff := public.plc_risk_scope('gate_assessment_enabled', p_regions, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  -- No NULL/blank in the decisive fields, and probability/impact are whole
  -- numbers 1-5 (a NULL never slips past a comparison into the row).
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR coalesce(btrim(p_body ->> 'risk_id'), '') = ''
     OR coalesce(btrim(p_body ->> 'title'), '') = ''
     OR coalesce(btrim(p_body ->> 'project_id'), '') = ''
     OR coalesce(btrim(p_body ->> 'plc_version_id'), '') = ''
     OR coalesce(btrim(p_body ->> 'stage_id'), '') = ''
     OR coalesce(btrim(p_body ->> 'owner_id'), '') = ''
     OR coalesce(p_body ->> 'probability', '') !~ '^[1-5]$'
     OR coalesce(p_body ->> 'impact', '') !~ '^[1-5]$'
     OR (p_body ? 'region_id' AND p_body -> 'region_id' IS DISTINCT FROM 'null'::jsonb AND body_region IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/link', 'invalid',
        'risk_id, title, project_id, plc_version_id, stage_id and owner_id are required; probability and impact are whole numbers 1-5.')));
  END IF;
  IF body_region IS NOT NULL AND eff IS NOT NULL AND NOT (body_region = ANY (eff)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The stated region is outside your current risks edit regions.'));
  END IF;
  SELECT * INTO r FROM public.plc_risk_links WHERE risk_id = p_body ->> 'risk_id' FOR UPDATE;
  IF FOUND THEN
    PERFORM public.plc_risk_require_link_scope(r, eff);
    IF r.project_id <> p_body ->> 'project_id' OR r.plc_version_id <> p_body ->> 'plc_version_id'
       OR r.stage_id <> p_body ->> 'stage_id'
       OR coalesce(r.wbs_package_id, '') <> coalesce(nullif(p_body ->> 'wbs_package_id', ''), '') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Linked record belongs to another project, PLC version, stage or WBS package; the link is refused and the original context is kept.'));
    END IF;
    IF expected IS NULL OR expected <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF r.status <> 'open' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A realised or closed PLC risk link is not rewritten; reopen it by decision first.'));
    END IF;
    IF body_region IS NOT NULL AND r.region_id IS NOT NULL AND body_region <> r.region_id THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A PLC risk link keeps its region; it is never moved across regions by a save.'));
    END IF;
    UPDATE public.plc_risk_links SET title = p_body ->> 'title',
      probability = (p_body ->> 'probability')::int, impact = (p_body ->> 'impact')::int,
      owner_id = p_body ->> 'owner_id', content_version = content_version + 1,
      region_id = coalesce(region_id, body_region,
        (SELECT st.region_id FROM public.sites st
          WHERE (st.id::text = plc_risk_links.project_id OR st.project_id::text = plc_risk_links.project_id)
            AND st.region_id IS NOT NULL LIMIT 1),
        CASE WHEN eff IS NOT NULL AND cardinality(eff) = 1 THEN eff[1] END),
      row_version = row_version + 1, updated_by = actor, updated_at = now()
     WHERE risk_id = r.risk_id RETURNING * INTO r;
  ELSE
    -- Stamp the region: stated (checked in scope above), else the project
    -- site's, else a single-region actor's only region. A multi-region
    -- actor must state it; an all-regions actor may leave it NULL (the
    -- link is then visible/writable only to all-regions actors).
    new_region := coalesce(body_region,
      (SELECT st.region_id FROM public.sites st
        WHERE st.id::text = p_body ->> 'project_id' OR st.project_id::text = p_body ->> 'project_id'
        LIMIT 1),
      CASE WHEN eff IS NOT NULL AND cardinality(eff) = 1 THEN eff[1] END);
    IF new_region IS NOT NULL AND eff IS NOT NULL AND NOT (new_region = ANY (eff)) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'This project site is outside your current risks edit regions.'));
    END IF;
    IF new_region IS NULL AND eff IS NOT NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/region_id', 'required',
          'State the region this PLC risk link belongs to (inside your current risks edit regions).')));
    END IF;
    INSERT INTO public.plc_risk_links (risk_id, title, project_id, plc_version_id, stage_id, wbs_package_id,
        probability, impact, owner_id, region_id, created_by, updated_by)
    VALUES (p_body ->> 'risk_id', p_body ->> 'title', p_body ->> 'project_id', p_body ->> 'plc_version_id',
        p_body ->> 'stage_id', nullif(p_body ->> 'wbs_package_id', ''),
        (p_body ->> 'probability')::int, (p_body ->> 'impact')::int, p_body ->> 'owner_id', new_region, actor, actor)
    RETURNING * INTO r;
  END IF;
  INSERT INTO public.plc_risk_events (idempotency_key, risk_id, event_kind, payload, actor_id)
  VALUES ('plc-risk-link:' || r.risk_id || ':v' || r.content_version, r.risk_id, 'link_saved',
          jsonb_build_object('row_version', r.row_version, 'content_version', r.content_version), actor)
  ON CONFLICT (idempotency_key) DO NOTHING;
  PERFORM public.log_audit_write('plc_risk_link_save', 'plc_risk_link', r.risk_id, NULL,
    public.plc_risk_link_json(r), btrim(p_reason));
  RETURN public.plc_risk_link_json(r);
END $$;


-- Register binding (PLC-078): bind one PLC risk link to the one Risks
-- register record it contextualises. The register is never rebuilt and
-- its score is never recomputed here: a rated register record whose
-- probability/impact disagree with the link refuses, so the two can
-- never carry two scores. Binding is immutable once made (same record
-- again is an idempotent no-op, a different one refuses), one register
-- entity binds to at most one PLC link, and the record must be the
-- current, not voided Risks version inside the caller's current risks
-- regions at apply time.
CREATE OR REPLACE FUNCTION public.plc_risk_register_bind(p_body jsonb, p_regions integer[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); eff integer[];
        r public.plc_risk_links%ROWTYPE; rec public.register_records%ROWTYPE; rid uuid;
BEGIN
  eff := public.plc_risk_scope('gate_assessment_enabled', p_regions, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_body ->> 'register_record_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/register_record_id', 'invalid', 'A Risks register record id (uuid) is required to bind.')));
  END IF;
  rid := (p_body ->> 'register_record_id')::uuid;
  SELECT * INTO r FROM public.plc_risk_links WHERE risk_id = p_body ->> 'risk_id' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.plc_risk_require_link_scope(r, eff);
  SELECT * INTO rec FROM public.register_records
   WHERE id = rid AND register_key = 'risks' AND is_current AND state <> 'voided'
     AND (eff IS NULL OR is_global OR region_id = ANY (eff));
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/register_record_id', 'invalid', 'Only the current, not voided Risks register record inside your current risks regions can bind; a superseded, voided, other-register or out-of-region record refuses with no write.')));
  END IF;
  IF r.register_entity_id IS NOT NULL THEN
    IF r.register_entity_id = rec.entity_id THEN
      RETURN public.plc_risk_link_json(r) || jsonb_build_object('already_bound', true);
    END IF;
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This PLC risk link is already bound to another Risks register record; the original binding is kept and never rewritten.'));
  END IF;
  IF r.status <> 'open' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A realised or closed PLC risk link is not rebound; its origin stays as recorded.'));
  END IF;
  IF (CASE WHEN (p_body ->> 'expected_row_version') ~ '^[0-9]+$'
          THEN (p_body ->> 'expected_row_version')::int END) IS DISTINCT FROM r.row_version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF r.region_id IS NOT NULL AND rec.region_id IS NOT NULL AND NOT rec.is_global
     AND rec.region_id <> r.region_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/register_record_id', 'invalid', 'The register record belongs to another region than this PLC link; the binding is refused.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.plc_risk_links WHERE register_entity_id = rec.entity_id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'That Risks register record is already bound to another PLC risk link; one register risk carries one life-cycle context.'));
  END IF;
  IF (rec.data ->> 'probability') ~ '^[1-5]$' AND (rec.data ->> 'impact') ~ '^[1-5]$'
     AND ((rec.data ->> 'probability')::int <> r.probability OR (rec.data ->> 'impact')::int <> r.impact) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/register_record_id', 'invalid', 'The register probability/impact disagree with this PLC link; align them first so the risk never carries two scores.')));
  END IF;
  UPDATE public.plc_risk_links SET register_entity_id = rec.entity_id, register_record_id = rec.id,
    region_id = coalesce(region_id, rec.region_id),
    register_bound_at = now(), register_bound_by = actor,
    row_version = row_version + 1, updated_by = actor, updated_at = now()
   WHERE risk_id = r.risk_id RETURNING * INTO r;
  INSERT INTO public.plc_risk_events (idempotency_key, risk_id, event_kind, payload, actor_id)
  VALUES ('plc-risk-register-bind:' || r.risk_id || ':' || rec.entity_id::text, r.risk_id, 'register_bound',
          jsonb_build_object('register_entity_id', rec.entity_id, 'register_record_id', rec.id), actor)
  ON CONFLICT (idempotency_key) DO NOTHING;
  PERFORM public.log_audit_write('plc_risk_register_bound', 'plc_risk_link', r.risk_id, NULL,
    public.plc_risk_link_json(r), btrim(p_reason));
  RETURN public.plc_risk_link_json(r) || jsonb_build_object('already_bound', false);
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_realise(p_body jsonb, p_regions integer[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); eff integer[];
        r public.plc_risk_links%ROWTYPE; key text;
BEGIN
  eff := public.plc_risk_scope('realise_preview_enabled', p_regions, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.plc_risk_links WHERE risk_id = p_body ->> 'risk_id' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.plc_risk_require_link_scope(r, eff);
  IF r.register_entity_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.pmo_risk_visible(eff) v WHERE v.entity_id = r.register_entity_id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The bound Risks register record is no longer current or inside your current risks regions; realisation refuses with no write.'));
  END IF;
  key := 'plc-risk-realise:' || r.risk_id || ':v' || r.content_version;
  IF r.realised_issue_id IS NOT NULL THEN
    IF r.realised_issue_id = p_body ->> 'issue_id' THEN
      RETURN public.plc_risk_link_json(r) || jsonb_build_object('idempotency_key', key, 'already_realised', true);
    END IF;
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Risk already realised; the original link is kept and no second issue is created.'));
  END IF;
  IF r.status = 'closed' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A closed risk cannot be realised; reopen it by decision first.'));
  END IF;
  IF (CASE WHEN (p_body ->> 'expected_row_version') ~ '^[0-9]+$'
          THEN (p_body ->> 'expected_row_version')::int END) IS DISTINCT FROM r.row_version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  -- Every decisive field is required and valid: a NULL issue/owner/
  -- evidence/date refuses instead of passing a NULL comparison.
  IF coalesce(btrim(p_body ->> 'issue_id'), '') = ''
     OR nullif(btrim(coalesce(p_body ->> 'evidence_ref', '')), '') IS NULL
     OR nullif(btrim(coalesce(p_body ->> 'owner_id', '')), '') IS NULL
     OR public.plc_risk_date(p_body ->> 'due_date') IS NULL
     OR public.plc_risk_date(p_body ->> 'realised_at') IS NULL
     OR public.plc_risk_date(p_body ->> 'due_date') < public.plc_risk_date(p_body ->> 'realised_at') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/realise', 'invalid', 'Realisation needs occurrence evidence, a named issue owner and a due date on or after the realisation date.')));
  END IF;
  UPDATE public.plc_risk_links SET status = 'realised', realised_issue_id = p_body ->> 'issue_id',
    issue_owner_id = p_body ->> 'owner_id', issue_due_date = (p_body ->> 'due_date')::date,
    realised_at = (p_body ->> 'realised_at')::date, evidence_ref = p_body ->> 'evidence_ref',
    issue_status = 'open', row_version = row_version + 1, updated_by = actor, updated_at = now()
   WHERE risk_id = r.risk_id RETURNING * INTO r;
  INSERT INTO public.plc_risk_events (idempotency_key, risk_id, event_kind, payload, actor_id)
  VALUES (key, r.risk_id, 'realised', jsonb_build_object('issue_id', r.realised_issue_id), actor)
  ON CONFLICT (idempotency_key) DO NOTHING;
  PERFORM public.log_audit_write('plc_risk_realised', 'plc_risk_link', r.risk_id, NULL,
    public.plc_risk_link_json(r), btrim(p_reason));
  RETURN public.plc_risk_link_json(r) || jsonb_build_object('idempotency_key', key, 'already_realised', false);
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_close_by_verification(p_body jsonb, p_regions integer[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); eff integer[];
        r public.plc_risk_links%ROWTYPE;
BEGIN
  eff := public.plc_risk_scope('close_preview_enabled', p_regions, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.plc_risk_links WHERE risk_id = p_body ->> 'risk_id' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.plc_risk_require_link_scope(r, eff);
  IF r.register_entity_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.pmo_risk_visible(eff) v WHERE v.entity_id = r.register_entity_id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The bound Risks register record is no longer current or inside your current risks regions; closure refuses with no write.'));
  END IF;
  IF r.issue_status IS DISTINCT FROM 'resolved' AND coalesce(p_body ->> 'issue_status', '') <> 'resolved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'An open issue cannot be closed; resolve it, then verify the resolution.'));
  END IF;
  IF r.status = 'closed' OR r.issue_status = 'closed' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Issue is already closed.'));
  END IF;
  IF (CASE WHEN (p_body ->> 'expected_row_version') ~ '^[0-9]+$'
          THEN (p_body ->> 'expected_row_version')::int END) IS DISTINCT FROM r.row_version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF r.realised_issue_id IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a realised risk issue closes by verification.'));
  END IF;
  -- Resolver/verifier/evidence/dates are all required and valid; a NULL
  -- in any of them refuses (NULL = NULL is not separation of duties).
  IF coalesce(btrim(p_body ->> 'resolved_by'), '') = ''
     OR coalesce(btrim(p_body ->> 'verified_by'), '') = ''
     OR btrim(p_body ->> 'verified_by') = btrim(p_body ->> 'resolved_by')
     OR nullif(btrim(coalesce(p_body ->> 'verification_evidence_ref', '')), '') IS NULL
     OR public.plc_risk_date(p_body ->> 'resolved_at') IS NULL
     OR public.plc_risk_date(p_body ->> 'verified_at') IS NULL
     OR public.plc_risk_date(p_body ->> 'verified_at') < public.plc_risk_date(p_body ->> 'resolved_at') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/close', 'invalid', 'Closure is by verification only: verifier differs from resolver, evidence is required and verification never predates resolution.')));
  END IF;
  IF coalesce(p_body ->> 'residual_probability', '') !~ '^[1-5]$'
     OR coalesce(p_body ->> 'residual_impact', '') !~ '^[1-5]$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/close', 'invalid', 'Residual probability and impact are whole numbers 1-5; a missing residual never closes.')));
  END IF;
  IF (p_body ->> 'residual_probability')::int * (p_body ->> 'residual_impact')::int >= 20 THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Residual risk is still critical; the issue stays open and escalates instead of closing.'));
  END IF;
  UPDATE public.plc_risk_links SET status = 'closed', issue_status = 'closed',
    resolved_by = p_body ->> 'resolved_by', resolved_at = (p_body ->> 'resolved_at')::date,
    verified_by = p_body ->> 'verified_by', verified_at = (p_body ->> 'verified_at')::date,
    verification_evidence_ref = p_body ->> 'verification_evidence_ref',
    residual_probability = (p_body ->> 'residual_probability')::int,
    residual_impact = (p_body ->> 'residual_impact')::int,
    row_version = row_version + 1, updated_by = actor, updated_at = now()
   WHERE risk_id = r.risk_id RETURNING * INTO r;
  INSERT INTO public.plc_risk_events (idempotency_key, risk_id, event_kind, payload, actor_id)
  VALUES ('plc-risk-close:' || r.risk_id || ':v' || r.content_version, r.risk_id, 'closed_by_verification',
          jsonb_build_object('issue_id', r.realised_issue_id, 'verified_by', r.verified_by), actor)
  ON CONFLICT (idempotency_key) DO NOTHING;
  PERFORM public.log_audit_write('plc_risk_closed_by_verification', 'plc_risk_link', r.risk_id, NULL,
    public.plc_risk_link_json(r), btrim(p_reason));
  RETURN public.plc_risk_link_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.plc_risk_exception_save(p_body jsonb, p_regions integer[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); eff integer[]; nid uuid;
        r public.plc_risk_links%ROWTYPE;
BEGIN
  eff := public.plc_risk_scope('gate_assessment_enabled', p_regions, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(btrim(p_body ->> 'risk_id'), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/risk_id', 'required', 'The PLC risk link is required.')));
  END IF;
  SELECT * INTO r FROM public.plc_risk_links WHERE risk_id = p_body ->> 'risk_id' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.plc_risk_require_link_scope(r, eff);
  IF p_body ->> 'category' IN ('safety', 'technical_acceptance') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'No exception for safety or technical acceptance, ever; separation of duties is likewise never excepted.'));
  END IF;
  IF coalesce(p_body ->> 'category', '') NOT IN ('schedule', 'cost', 'scope', 'quality')
     OR char_length(btrim(coalesce(p_body ->> 'reason', ''))) NOT BETWEEN 3 AND 1000
     OR coalesce(btrim(p_body ->> 'scope'), '') = ''
     OR coalesce(btrim(p_body ->> 'owner_id'), '') = ''
     OR public.plc_risk_date(p_body ->> 'expires_at') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/exception', 'invalid',
        'category is schedule/cost/scope/quality; reason, scope, owner and a valid expires_at date are required.')));
  END IF;
  IF public.plc_risk_date(p_body ->> 'expires_at') < current_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/expires_at', 'invalid', 'An expired exception blocks again; save a current expiry.')));
  END IF;
  INSERT INTO public.plc_risk_exceptions (risk_id, reason, scope, owner_id, expires_at, category, created_by)
  VALUES (r.risk_id, btrim(p_body ->> 'reason'), p_body ->> 'scope', p_body ->> 'owner_id',
          public.plc_risk_date(p_body ->> 'expires_at'), p_body ->> 'category', actor)
  RETURNING id INTO nid;
  INSERT INTO public.plc_risk_events (idempotency_key, risk_id, event_kind, payload, actor_id)
  VALUES ('plc-risk-exception:' || nid::text, r.risk_id, 'exception_saved',
          jsonb_build_object('exception_id', nid, 'expires_at', p_body ->> 'expires_at'), actor)
  ON CONFLICT (idempotency_key) DO NOTHING;
  PERFORM public.log_audit_write('plc_risk_exception_save', 'plc_risk_link', r.risk_id, NULL,
    jsonb_build_object('exception_id', nid, 'category', p_body ->> 'category'), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'risk_id', r.risk_id, 'expires_at', p_body ->> 'expires_at');
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.plc_risk_links, public.plc_risk_exceptions, public.plc_risk_events TO pmis_definer;
GRANT SELECT, DELETE ON public.plc_risk_links, public.plc_risk_exceptions, public.plc_risk_events TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_risk_plc_settings()', 'pmo_risk_plc_settings_state()', 'admin_set_pmo_risk_plc_settings(jsonb,text,integer)', 'plc_risk_require(text,integer[])', 'plc_risk_scope(text,integer[],text)', 'plc_risk_link_in_scope(public.plc_risk_links,integer[])', 'plc_risk_require_link_scope(public.plc_risk_links,integer[])', 'plc_risk_date(text)', 'plc_risk_link_json(public.plc_risk_links)', 'plc_risk_links_json(text,integer[])', 'plc_risk_link_save(jsonb,integer[],text)', 'plc_risk_register_bind(jsonb,integer[],text)', 'plc_risk_realise(jsonb,integer[],text)', 'plc_risk_close_by_verification(jsonb,integer[],text)', 'plc_risk_exception_save(jsonb,integer[],text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_risk_plc_settings_state(), public.admin_set_pmo_risk_plc_settings(jsonb,text,integer), public.plc_risk_links_json(text,integer[]), public.plc_risk_link_save(jsonb,integer[],text), public.plc_risk_register_bind(jsonb,integer[],text), public.plc_risk_realise(jsonb,integer[],text), public.plc_risk_close_by_verification(jsonb,integer[],text), public.plc_risk_exception_save(jsonb,integer[],text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.plc_risk_links, public.plc_risk_exceptions, public.plc_risk_events FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app')) THEN
    EXECUTE 'REVOKE ALL ON public.plc_risk_links, public.plc_risk_exceptions, public.plc_risk_events FROM '
      || (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app'));
  END IF;
END $$;

-- Data reset coverage (0152): classify plc_risk_events, plc_risk_exceptions, plc_risk_links delete/sites (idempotent).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''plc_risk_events''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''plc_risk_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''plc_risk_exceptions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''plc_risk_links'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''plc_risk_events''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''plc_risk_events'', ''plc_risk_exceptions'', ''plc_risk_links'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries delete-order anchor was not found'; END IF;
END $$;
