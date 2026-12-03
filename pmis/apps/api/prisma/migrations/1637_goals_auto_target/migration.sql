-- 1637_goals_auto_target: the target number of a goal is fully automatic (DAY1-44, approved 2026-11-27 20:28). Contract 0.15.1637.
-- Mirror: db/sql/1637_goals_auto_target.sql (kept identical to prisma/migrations/1637_goals_auto_target/migration.sql).
--
--   A goal used to type its target N by hand. Now the target is the number of sites in the goal's scope (active, not cancelled, in the region of
--   the goal, or in all regions), counted as the caller, so the same row-level security limits the figure as limits the progress. A typed number
--   is the exceptional manual override: it counts only while Settings > Dashboard target policy has manual_override on (0524: off by default, a
--   written reason, one audit row). goals_progress() answers the effective target, the derived one and which of the two is in force; a goal whose
--   scope holds no site answers percent null and the new status no_sites. admin_save_goals() accepts an empty target (null = automatic) and keeps
--   checking a typed one (a whole number from 1 to 100000). Both functions are redefined as a whole: 0251 is their only definition, nothing patches
--   them, and CREATE OR REPLACE keeps the owner and the existing grants. No new table, key, grant or permission.

CREATE OR REPLACE FUNCTION goals_progress() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  out jsonb := '[]'::jsonb; g jsonb; d0 date; d1 date; today date := public.cal_today(); n bigint; exp numeric; pct numeric; st text;
  tgt int; derived int; src text; ovr boolean := coalesce((public.dashboard_target_policy_state() ->> 'manual_override')::boolean, false);
BEGIN
  FOR g IN SELECT e FROM jsonb_array_elements(public.goals_json() -> 'goals') e
           WHERE coalesce((e ->> 'active')::boolean, true) LOOP
    d0 := date_trunc(g ->> 'period', today)::date;
    d1 := (d0 + CASE g ->> 'period' WHEN 'month' THEN interval '1 month' WHEN 'quarter' THEN interval '3 months' ELSE interval '1 year' END)::date - 1;
    -- 1637 (DAY1-44): the automatic target is every site that could reach the milestone in the scope of the goal.
    SELECT count(*) INTO derived
      FROM public.sites s
      WHERE s.is_active AND s.overall_status <> 'cancelled'
        AND (g -> 'region_id' IS NULL OR jsonb_typeof(g -> 'region_id') = 'null' OR s.region_id = (g ->> 'region_id')::int);
    IF ovr AND jsonb_typeof(g -> 'target') = 'number' THEN tgt := (g ->> 'target')::int; src := 'manual'; ELSE tgt := derived; src := 'derived'; END IF;
    SELECT count(DISTINCT s.id) INTO n
      FROM public.task_instances ti
      JOIN public.task_definitions td ON td.id = ti.task_def_id
      JOIN public.sites s ON s.id = ti.site_id
      WHERE td.code = g ->> 'metric' AND ti.state::text = 'approved' AND ti.actual_date >= d0 AND ti.actual_date <= least(today, d1)
        AND s.is_active AND s.overall_status <> 'cancelled'
        AND (g -> 'region_id' IS NULL OR jsonb_typeof(g -> 'region_id') = 'null' OR s.region_id = (g ->> 'region_id')::int);
    exp := round(100.0 * (today - d0 + 1) / (d1 - d0 + 1), 1);
    pct := CASE WHEN tgt > 0 THEN round(100.0 * n / tgt, 1) ELSE NULL END;
    st := CASE WHEN tgt <= 0 THEN 'no_sites' WHEN pct >= 100 THEN 'achieved' WHEN pct >= exp THEN 'on_track' WHEN pct >= exp - 15 THEN 'at_risk' ELSE 'behind' END;
    out := out || jsonb_build_object('id', g ->> 'id', 'name_en', g ->> 'name_en', 'name_ar', g ->> 'name_ar', 'metric', g ->> 'metric',
             'region_id', g -> 'region_id', 'period', g ->> 'period', 'period_start', d0, 'period_end', d1, 'target', tgt,
             'derived_target', derived, 'target_source', src,
             'actual', n, 'percent', pct, 'expected_percent', exp, 'status', st);
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION admin_save_goals(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; cat jsonb := public.goals_catalogue(); errs jsonb := '[]'::jsonb; g jsonb; i int := 0; v int; ids text[] := ARRAY[]::text[]; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('dashboard.goals', '{"version":0,"goals":[]}'::jsonb, 'Goals with automatic progress (migration 0251).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.goals' FOR UPDATE;
  cur := public.goals_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' OR jsonb_typeof(p_config -> 'goals') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/goals', 'required', 'A list of goals is required.')));
  END IF;
  IF jsonb_array_length(p_config -> 'goals') > 50 THEN errs := errs || public.reg_err_item('/goals', 'too_many', 'At most 50 goals.'); END IF;
  FOR g IN SELECT e FROM jsonb_array_elements(p_config -> 'goals') e LOOP
    i := i + 1;
    IF jsonb_typeof(g) <> 'object' THEN errs := errs || public.reg_err_item('/goals/' || i, 'invalid', 'An object.'); CONTINUE; END IF;
    FOR k IN SELECT jsonb_object_keys(g) LOOP
      IF k NOT IN ('id', 'name_en', 'name_ar', 'metric', 'region_id', 'period', 'target', 'active') THEN errs := errs || public.reg_err_item('/goals/' || i || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
    IF coalesce(g ->> 'id', '') !~ '^[a-z0-9-]{3,40}$' THEN errs := errs || public.reg_err_item('/goals/' || i || '/id', 'invalid', '3 to 40 characters: a-z, 0-9, hyphen.');
    ELSIF g ->> 'id' = ANY (ids) THEN errs := errs || public.reg_err_item('/goals/' || i || '/id', 'duplicate', 'Used twice.');
    ELSE ids := ids || (g ->> 'id'); END IF;
    IF jsonb_typeof(g -> 'name_en') IS DISTINCT FROM 'string' OR length(btrim(g ->> 'name_en')) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/goals/' || i || '/name_en', 'invalid', '1 to 120 characters.'); END IF;
    IF g ? 'name_ar' AND jsonb_typeof(g -> 'name_ar') NOT IN ('null', 'string') OR length(coalesce(g ->> 'name_ar', '')) > 120 THEN errs := errs || public.reg_err_item('/goals/' || i || '/name_ar', 'invalid', 'At most 120 characters.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cat -> 'metrics') m WHERE m ->> 'code' = g ->> 'metric') THEN errs := errs || public.reg_err_item('/goals/' || i || '/metric', 'unknown_metric', 'Not a milestone task.'); END IF;
    IF g ? 'region_id' AND jsonb_typeof(g -> 'region_id') <> 'null' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cat -> 'regions') r WHERE r ->> 'id' = g ->> 'region_id') THEN errs := errs || public.reg_err_item('/goals/' || i || '/region_id', 'unknown_region', 'Not a region.'); END IF;
    IF coalesce(g ->> 'period', '') NOT IN ('month', 'quarter', 'year') THEN errs := errs || public.reg_err_item('/goals/' || i || '/period', 'invalid', 'month, quarter or year.'); END IF;
    -- 1637 (DAY1-44): the target may stay empty (fully automatic); a typed one is the exceptional manual override and is checked as before.
    IF g ? 'target' AND jsonb_typeof(g -> 'target') IS DISTINCT FROM 'null'
       AND (jsonb_typeof(g -> 'target') IS DISTINCT FROM 'number' OR (g ->> 'target')::numeric < 1 OR (g ->> 'target')::numeric > 100000 OR (g ->> 'target')::numeric <> trunc((g ->> 'target')::numeric))
    THEN errs := errs || public.reg_err_item('/goals/' || i || '/target', 'invalid', 'A whole number from 1 to 100000, or empty for the automatic target.'); END IF;
    IF g ? 'active' AND jsonb_typeof(g -> 'active') <> 'boolean' THEN errs := errs || public.reg_err_item('/goals/' || i || '/active', 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'catalogue' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'goals', p_config -> 'goals'), updated_by = public.app_actor(), updated_at = now() WHERE key = 'dashboard.goals';
  after := public.goals_json();
  PERFORM public.log_audit_write('goals_update', 'setting', 'dashboard.goals', before, after - 'catalogue' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;
