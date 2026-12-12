-- 9686_baseline_settings_counters (PMO bundle J-3, settings + metrics, 2026-12-11): the pmo_baseline
-- settings group, the counters and the N-project rollup.
-- Mirror: db/sql/9686_baseline_settings_counters.sql (kept byte-identical).
--
-- WHAT. The five settings of the bundle in the System Values catalogue (group pmo_baseline, edited
-- in Settings > System Values; the Settings page of this bundle shows them read-only):
-- require_cut_off (bool, default true: approve needs a cut-off date), require_cost_match (bool,
-- default true: earned value needs a stored matching, otherwise a live computation is accepted and
-- marked 'live'), default_hourly_rate (int 0 to 100000, default 0 = unset: labour cost is unknown
-- until a rate exists), require_approved_weeks (bool, default true: only approved timesheet weeks
-- feed actuals), include_unbillable (bool, default true: unbillable entries count toward hours).
-- pmo_baseline_counters is the complete counter set (versions by status, sites with an approved
-- baseline, cost matches, periods by status, scenarios by status, person rates). pmo_baseline_rollup
-- aggregates baseline and earned-value state over any number of project ids at once (NULL = every
-- version): a portfolio holds N projects and the rollup takes an array of any length — no fixed
-- limit anywhere, per the N-project rule — and reports j1_pending true until the project object of
-- bundle J-1 lands, after which versions carry real project ids.
--
-- WHO. Reads only, no tables, no writes. The catalogue patch is the idempotent patch of migration
-- 8860: the row is added once, and the patch is a no-op when the key is already there.
-- Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

-- The pmo_baseline settings group: approve needs a cut-off date (bool, default true). Same
-- idempotent catalogue patch as 8860: the row is added once, and the patch is a no-op when the key
-- is already there.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "pmo_baseline.require_cut_off"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo_baseline", "key": "pmo_baseline.require_cut_off", "kind": "bool", "default": true}
  ]';
  IF def !~ '\\}\\s*\\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\\}(\\s*)\\]''::jsonb', '},' || replace(add_rows, '\\', '\\\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- The pmo_baseline settings group: earned value needs a stored cost matching (bool, default true).
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "pmo_baseline.require_cost_match"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo_baseline", "key": "pmo_baseline.require_cost_match", "kind": "bool", "default": true}
  ]';
  IF def !~ '\\}\\s*\\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\\}(\\s*)\\]''::jsonb', '},' || replace(add_rows, '\\', '\\\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- The pmo_baseline settings group: the default hourly rate for labour cost (int 0 to 100000,
-- default 0 = unset, so labour cost is unknown until a rate exists).
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "pmo_baseline.default_hourly_rate"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo_baseline", "key": "pmo_baseline.default_hourly_rate", "kind": "int", "min": 0, "max": 100000, "default": 0}
  ]';
  IF def !~ '\\}\\s*\\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\\}(\\s*)\\]''::jsonb', '},' || replace(add_rows, '\\', '\\\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- The pmo_baseline settings group: only approved timesheet weeks feed actuals (bool, default true).
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "pmo_baseline.require_approved_weeks"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo_baseline", "key": "pmo_baseline.require_approved_weeks", "kind": "bool", "default": true}
  ]';
  IF def !~ '\\}\\s*\\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\\}(\\s*)\\]''::jsonb', '},' || replace(add_rows, '\\', '\\\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- The pmo_baseline settings group: unbillable entries count toward hours (bool, default true).
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "pmo_baseline.include_unbillable"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo_baseline", "key": "pmo_baseline.include_unbillable", "kind": "bool", "default": true}
  ]';
  IF def !~ '\\}\\s*\\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\\}(\\s*)\\]''::jsonb', '},' || replace(add_rows, '\\', '\\\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- The complete counter set of the bundle.
CREATE OR REPLACE FUNCTION public.pmo_baseline_counters() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  RETURN jsonb_build_object(
    'versions', jsonb_build_object('total', (SELECT count(*) FROM public.baseline_versions),
      'draft', (SELECT count(*) FROM public.baseline_versions WHERE status = 'draft'),
      'approved', (SELECT count(*) FROM public.baseline_versions WHERE status = 'approved'),
      'superseded', (SELECT count(*) FROM public.baseline_versions WHERE status = 'superseded')),
    'sites_with_approved_baseline', (SELECT count(DISTINCT e.site_id) FROM public.baseline_entries e
       JOIN public.baseline_versions v ON v.id = e.version_id AND v.status = 'approved'),
    'cost_matches', (SELECT count(*) FROM public.pmo_baseline_cost_matches),
    'periods', jsonb_build_object('total', (SELECT count(*) FROM public.pmo_financial_periods),
      'open', (SELECT count(*) FROM public.pmo_financial_periods WHERE status = 'open'),
      'closed', (SELECT count(*) FROM public.pmo_financial_periods WHERE status = 'closed')),
    'scenarios', jsonb_build_object('total', (SELECT count(*) FROM public.pmo_scenarios),
      'draft', (SELECT count(*) FROM public.pmo_scenarios WHERE status = 'draft'),
      'active', (SELECT count(*) FROM public.pmo_scenarios WHERE status = 'active'),
      'archived', (SELECT count(*) FROM public.pmo_scenarios WHERE status = 'archived')),
    'scenario_refs', (SELECT count(*) FROM public.pmo_scenario_refs),
    'person_rates', (SELECT count(*) FROM public.pmo_person_rates));
END $$;

-- Baseline and earned-value state over any number of project ids at once (NULL = every version).
-- A portfolio holds N projects: the input is an array of any length and every project in it is
-- reported, even one with no versions yet (status 'unavailable', reason 'no_approved_baseline').
-- j1_pending is true until the project object of bundle J-1 lands; versions created before that
-- carry no project id and roll up under project_id null.
CREATE OR REPLACE FUNCTION public.pmo_baseline_rollup(p_project_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; j1 boolean := to_regclass('public.projects') IS NOT NULL; items jsonb := '[]'::jsonb;
  pid uuid; v_ids uuid[]; n_sites int; n_appr int; n_valid int; n_unav int; planned numeric; earned numeric; actual numeric;
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  IF p_project_ids IS NULL THEN
    SELECT coalesce(array_agg(DISTINCT project_id), ARRAY[NULL::uuid]) INTO p_project_ids FROM public.baseline_versions;
  END IF;
  FOREACH pid IN ARRAY p_project_ids LOOP
    SELECT array_agg(DISTINCT v.id) INTO v_ids FROM public.baseline_versions v WHERE (pid IS NULL AND v.project_id IS NULL) OR (pid IS NOT NULL AND v.project_id = pid);
    SELECT count(DISTINCT e.site_id) INTO n_sites FROM public.baseline_entries e
     WHERE e.version_id = ANY (coalesce(v_ids, ARRAY[]::uuid[])) AND (regs IS NULL OR e.region_id = ANY (regs));
    SELECT count(DISTINCT e.site_id) INTO n_appr FROM public.baseline_entries e
      JOIN public.baseline_versions v ON v.id = e.version_id AND v.status = 'approved'
     WHERE e.version_id = ANY (coalesce(v_ids, ARRAY[]::uuid[])) AND (regs IS NULL OR e.region_id = ANY (regs));
    SELECT count(*) FILTER (WHERE (public.pmo_evm_status(sid) ->> 'status') = 'valid'),
           count(*) FILTER (WHERE (public.pmo_evm_status(sid) ->> 'status') = 'unavailable')
      INTO n_valid, n_unav FROM (SELECT DISTINCT e.site_id AS sid FROM public.baseline_entries e
       WHERE e.version_id = ANY (coalesce(v_ids, ARRAY[]::uuid[])) AND (regs IS NULL OR e.region_id = ANY (regs))) x;
    SELECT coalesce(sum(c.planned_cost), 0) INTO planned FROM public.pmo_baseline_costs c
     WHERE c.version_id = ANY (coalesce(v_ids, ARRAY[]::uuid[])) AND (regs IS NULL OR c.region_id = ANY (regs));
    SELECT coalesce(sum(m.actual_cost), 0) INTO actual FROM public.pmo_baseline_cost_matches m
     WHERE m.version_id = ANY (coalesce(v_ids, ARRAY[]::uuid[])) AND m.actual_cost IS NOT NULL AND (regs IS NULL OR m.region_id = ANY (regs));
    earned := NULL;
    items := items || jsonb_build_object('project_id', pid, 'versions', coalesce(array_length(v_ids, 1), 0),
      'sites', coalesce(n_sites, 0), 'sites_with_approved_baseline', coalesce(n_appr, 0),
      'evm_valid', coalesce(n_valid, 0), 'evm_unavailable', coalesce(n_unav, 0),
      'planned_cost', round(coalesce(planned, 0), 2), 'actual_cost', round(coalesce(actual, 0), 2));
  END LOOP;
  RETURN jsonb_build_object('projects', items, 'j1_pending', NOT j1,
    'totals', jsonb_build_object('projects', coalesce(array_length(p_project_ids, 1), 0),
      'sites', (SELECT coalesce(sum((p ->> 'sites')::int), 0) FROM jsonb_array_elements(items) p),
      'evm_valid', (SELECT coalesce(sum((p ->> 'evm_valid')::int), 0) FROM jsonb_array_elements(items) p),
      'evm_unavailable', (SELECT coalesce(sum((p ->> 'evm_unavailable')::int), 0) FROM jsonb_array_elements(items) p)));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_baseline_counters()', 'pmo_baseline_rollup(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_baseline_counters(), public.pmo_baseline_rollup(uuid[]) TO pmis_app;
  END IF;
END $$;
