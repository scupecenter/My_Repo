-- 2790_delay_risk (N-137): predictive delay risk of a site, four transparent rules, no model. Off until an admin turns it on in Settings > Dashboard.
-- Mirror: db/sql/2790_delay_risk.sql (kept byte-identical).
--
-- Adds the setting dashboard.delay_risk (no new table) and:
--   delay_risk_catalogue()        the four rules, their limits and defaults.
--   delay_risk_json()             stored values over the defaults, switch default false, version (seconds of the last change, 0 when never saved).
--   admin_save_delay_risk(...)    admin.settings edit for all regions, reason, If-Match, one audit row `delay_risk_update`.
--   site_delay_risk_all()         one row per visible site: score 0-100, band, per-rule parts. SECURITY INVOKER: row security applies as for the lists.
-- Rules: milestone_open_tasks (open tasks planned near today), repeated_snags (snags raised in the window), slow_approvals (a review or approval level
-- open too long), late_warehouse_issue (pending issue documents older than the window). Points of a rule = min(weight, weight * n / full_at).

CREATE OR REPLACE FUNCTION delay_risk_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{
    "rules": [
      {"code":"milestone_open_tasks","label_en":"Milestone approaching with open tasks","label_ar":"معلم قريب مع مهام مفتوحة","weight":35,"days":14,"full_at":5,"days_min":1,"days_max":365},
      {"code":"repeated_snags","label_en":"Repeated snags","label_ar":"ملاحظات متكررة","weight":25,"days":90,"full_at":4,"days_min":1,"days_max":730},
      {"code":"slow_approvals","label_en":"Slow approvals","label_ar":"موافقات بطيئة","weight":20,"days":5,"full_at":4,"days_min":1,"days_max":365},
      {"code":"late_warehouse_issue","label_en":"Late warehouse issue","label_ar":"صرف مستودع متأخر","weight":20,"days":3,"full_at":2,"days_min":1,"days_max":365}
    ],
    "amber_from": 30, "red_from": 60
  }'::jsonb
$$;

CREATE OR REPLACE FUNCTION delay_risk_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; rules jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.delay_risk';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'code', e ->> 'code', 'label_en', e ->> 'label_en', 'label_ar', e ->> 'label_ar',
           'days_min', e -> 'days_min', 'days_max', e -> 'days_max',
           'default_weight', e -> 'weight', 'default_days', e -> 'days', 'default_full_at', e -> 'full_at',
           'enabled', coalesce((s.value -> 'rules' -> (e ->> 'code') ->> 'enabled')::boolean, true),
           'weight', coalesce(s.value -> 'rules' -> (e ->> 'code') -> 'weight', e -> 'weight'),
           'days', coalesce(s.value -> 'rules' -> (e ->> 'code') -> 'days', e -> 'days'),
           'full_at', coalesce(s.value -> 'rules' -> (e ->> 'code') -> 'full_at', e -> 'full_at')) ORDER BY ord), '[]'::jsonb)
    INTO rules FROM jsonb_array_elements(public.delay_risk_catalogue() -> 'rules') WITH ORDINALITY AS t(e, ord);
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'rules', rules,
    'amber_from', coalesce(s.value -> 'amber_from', public.delay_risk_catalogue() -> 'amber_from'),
    'red_from', coalesce(s.value -> 'red_from', public.delay_risk_catalogue() -> 'red_from'),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_delay_risk(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; e jsonb; k text; it jsonb; store jsonb := '{}'::jsonb; rules jsonb := '{}'::jsonb;
        amber numeric; red numeric; wsum numeric := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.delay_risk', '{}'::jsonb, 'N-137: predictive delay risk of a site (four rules, weights, bands). Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.delay_risk' FOR UPDATE;
  cur := public.delay_risk_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value -> 'rules') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value -> 'amber_from') IS DISTINCT FROM 'number' OR jsonb_typeof(p_value -> 'red_from') IS DISTINCT FROM 'number' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'required', 'enabled, rules (an object), amber_from and red_from are required.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_value -> 'rules') LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.delay_risk_catalogue() -> 'rules') c WHERE c ->> 'code' = k) THEN
      errs := errs || public.reg_err_item('/rules/' || k, 'unknown_key', 'Not one of the delay risk rules.');
    END IF;
  END LOOP;
  FOR e IN SELECT c FROM jsonb_array_elements(public.delay_risk_catalogue() -> 'rules') c LOOP
    k := e ->> 'code';
    it := p_value -> 'rules' -> k;
    IF jsonb_typeof(it) IS DISTINCT FROM 'object' OR jsonb_typeof(it -> 'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(it -> 'weight') IS DISTINCT FROM 'number' OR jsonb_typeof(it -> 'days') IS DISTINCT FROM 'number'
       OR jsonb_typeof(it -> 'full_at') IS DISTINCT FROM 'number' THEN
      errs := errs || public.reg_err_item('/rules/' || k, 'required', 'enabled, weight, days and full_at are required.');
      CONTINUE;
    END IF;
    IF (it ->> 'weight')::numeric <> trunc((it ->> 'weight')::numeric) OR (it ->> 'weight')::numeric NOT BETWEEN 0 AND 100 THEN
      errs := errs || public.reg_err_item('/rules/' || k || '/weight', 'invalid', 'A whole number from 0 to 100.');
    ELSIF (it ->> 'days')::numeric <> trunc((it ->> 'days')::numeric) OR (it ->> 'days')::numeric NOT BETWEEN (e ->> 'days_min')::numeric AND (e ->> 'days_max')::numeric THEN
      errs := errs || public.reg_err_item('/rules/' || k || '/days', 'invalid', 'A whole number from ' || (e ->> 'days_min') || ' to ' || (e ->> 'days_max') || '.');
    ELSIF (it ->> 'full_at')::numeric <> trunc((it ->> 'full_at')::numeric) OR (it ->> 'full_at')::numeric NOT BETWEEN 1 AND 1000 THEN
      errs := errs || public.reg_err_item('/rules/' || k || '/full_at', 'invalid', 'A whole number from 1 to 1000.');
    ELSE
      rules := rules || jsonb_build_object(k, jsonb_build_object('enabled', (it ->> 'enabled')::boolean, 'weight', (it ->> 'weight')::int,
                 'days', (it ->> 'days')::int, 'full_at', (it ->> 'full_at')::int));
    END IF;
  END LOOP;
  amber := (p_value ->> 'amber_from')::numeric; red := (p_value ->> 'red_from')::numeric;
  IF amber < 1 OR red > 100 OR amber >= red THEN
    errs := errs || public.reg_err_item('/amber_from', 'invalid_order', 'Amber starts at 1 or more and below red; red is at most 100.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  store := jsonb_build_object('enabled', (p_value ->> 'enabled')::boolean, 'rules', rules, 'amber_from', amber, 'red_from', red);
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = store, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'dashboard.delay_risk';
  after := public.delay_risk_json();
  PERFORM public.log_audit_write('delay_risk_update', 'setting', 'dashboard.delay_risk', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

-- One row per visible site. Nothing when the switch is off. INVOKER: the caller's row security decides which sites, tasks, snags and documents are seen.
CREATE OR REPLACE FUNCTION site_delay_risk_all() RETURNS TABLE (site_id uuid, site_code text, region_id integer, score integer, band text, parts jsonb)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.delay_risk_json(); r jsonb; w jsonb := '{}'::jsonb;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN RETURN; END IF;
  FOR r IN SELECT x FROM jsonb_array_elements(cfg -> 'rules') x LOOP
    w := w || jsonb_build_object(r ->> 'code', r);
  END LOOP;
  RETURN QUERY
  WITH c AS (
    SELECT s.id AS sid, s.site_code AS scode, s.region_id AS rid,
      (SELECT count(*) FROM public.task_instances t WHERE t.site_id = s.id AND t.state NOT IN ('approved', 'na', 'skipped', 'suspended') AND NOT t.is_na
         AND t.planned_date IS NOT NULL AND t.planned_date <= current_date + (w -> 'milestone_open_tasks' ->> 'days')::int) AS n1,
      (SELECT count(*) FROM public.snags g WHERE g.site_id = s.id AND g.status <> 'cancelled'
         AND g.raised_at >= now() - ((w -> 'repeated_snags' ->> 'days')::int * interval '1 day')) AS n2,
      (SELECT count(*) FROM public.task_instances t WHERE t.site_id = s.id AND t.state IN ('in_review', 'in_approval') AND t.level_opened_at IS NOT NULL
         AND t.level_opened_at < now() - ((w -> 'slow_approvals' ->> 'days')::int * interval '1 day')) AS n3,
      (SELECT count(*) FROM public.wh_movements m WHERE m.site_id = s.id AND m.kind = 'issue' AND m.status = 'pending'
         AND m.created_at < now() - ((w -> 'late_warehouse_issue' ->> 'days')::int * interval '1 day')) AS n4
    FROM public.sites s
  ), p AS (
    SELECT c.*,
      CASE WHEN (w -> 'milestone_open_tasks' ->> 'enabled')::boolean THEN least((w -> 'milestone_open_tasks' ->> 'weight')::numeric, (w -> 'milestone_open_tasks' ->> 'weight')::numeric * n1 / (w -> 'milestone_open_tasks' ->> 'full_at')::numeric) ELSE 0 END AS p1,
      CASE WHEN (w -> 'repeated_snags' ->> 'enabled')::boolean THEN least((w -> 'repeated_snags' ->> 'weight')::numeric, (w -> 'repeated_snags' ->> 'weight')::numeric * n2 / (w -> 'repeated_snags' ->> 'full_at')::numeric) ELSE 0 END AS p2,
      CASE WHEN (w -> 'slow_approvals' ->> 'enabled')::boolean THEN least((w -> 'slow_approvals' ->> 'weight')::numeric, (w -> 'slow_approvals' ->> 'weight')::numeric * n3 / (w -> 'slow_approvals' ->> 'full_at')::numeric) ELSE 0 END AS p3,
      CASE WHEN (w -> 'late_warehouse_issue' ->> 'enabled')::boolean THEN least((w -> 'late_warehouse_issue' ->> 'weight')::numeric, (w -> 'late_warehouse_issue' ->> 'weight')::numeric * n4 / (w -> 'late_warehouse_issue' ->> 'full_at')::numeric) ELSE 0 END AS p4
    FROM c
  ), q AS (SELECT p.*, least(100, round(p1 + p2 + p3 + p4))::int AS sc FROM p)
  SELECT q.sid, q.scode, q.rid, q.sc,
    CASE WHEN q.sc >= (cfg ->> 'red_from')::numeric THEN 'red' WHEN q.sc >= (cfg ->> 'amber_from')::numeric THEN 'amber' ELSE 'green' END,
    jsonb_build_array(
      jsonb_build_object('code', 'milestone_open_tasks', 'count', q.n1, 'points', round(q.p1, 1), 'threshold_days', (w -> 'milestone_open_tasks' ->> 'days')::int),
      jsonb_build_object('code', 'repeated_snags', 'count', q.n2, 'points', round(q.p2, 1), 'threshold_days', (w -> 'repeated_snags' ->> 'days')::int),
      jsonb_build_object('code', 'slow_approvals', 'count', q.n3, 'points', round(q.p3, 1), 'threshold_days', (w -> 'slow_approvals' ->> 'days')::int),
      jsonb_build_object('code', 'late_warehouse_issue', 'count', q.n4, 'points', round(q.p4, 1), 'threshold_days', (w -> 'late_warehouse_issue' ->> 'days')::int))
  FROM q;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['delay_risk_catalogue()', 'delay_risk_json()', 'admin_save_delay_risk(jsonb,text,integer)', 'site_delay_risk_all()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
