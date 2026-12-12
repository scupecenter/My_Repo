-- Milestone weight suggestion and dashboard display (C5-2, contract 0.15.10580).
-- Mirror: pmis/db/sql/10580_milestone_weight_suggestion.sql (byte-identical).
--
-- Builds on migration 10030 (M5-2: stage_definitions weight columns, display only).
-- 1. wf_milestone_weight_items gains the auto-suggested weight: the sum of the
--    milestone's counting task weights, with the difference from the current
--    milestone weight and whether it can be applied at all (0-100 and at least
--    one counting task). Advice only: reading it writes nothing and nothing
--    applies it automatically. Applying is an explicit user action through the
--    existing PUT weight endpoint (weights/edit, draft only, reason, audit).
-- 2. The setting workflow.milestone_weight_suggestion controls showing the
--    suggestion, showing the difference, warning when the task sum is over
--    100, and offering the explicit apply action. Default: all on. The
--    suggestion never writes, so showing it by default is the safest complete
--    choice; an admin can turn any part off (admin.settings edit, reason,
--    If-Match version inside the setting, audited).
-- 3. dash_milestone_weight_display() lists, for the latest published workflow
--    version, each milestone's display weight next to the sum of its counting
--    task weights, for the dashboard progress detail. Display only: no
--    progress function, EVM function or publish gate reads it; PMO progress
--    keeps using task weights.

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('workflow.milestone_weight_suggestion',
        '{"enabled":true,"show_difference":true,"warn_over_100":true,"allow_apply":true,"version":0}'::jsonb,
        'Milestone weight suggestion (C5-2): show the suggested weight (sum of counting task weights, advice only, never applied automatically), its difference, the over-100 warning and the explicit apply action.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.milestone_weight_suggestion_setting_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'workflow.milestone_weight_suggestion';
  v := coalesce(s.value, '{"enabled":true,"show_difference":true,"warn_over_100":true,"allow_apply":true,"version":0}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'show_difference', coalesce((v ->> 'show_difference')::boolean, true),
    'warn_over_100', coalesce((v ->> 'warn_over_100')::boolean, true),
    'allow_apply', coalesce((v ->> 'allow_apply')::boolean, true),
    'version', coalesce((v ->> 'version')::int, 0),
    'updated_at', s.updated_at,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION public.admin_save_milestone_weight_suggestion(
  p_enabled boolean, p_show_difference boolean, p_warn_over_100 boolean, p_allow_apply boolean,
  p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('workflow.milestone_weight_suggestion',
          '{"enabled":true,"show_difference":true,"warn_over_100":true,"allow_apply":true,"version":0}'::jsonb,
          'Milestone weight suggestion (C5-2): show the suggested weight (sum of counting task weights, advice only, never applied automatically), its difference, the over-100 warning and the explicit apply action.',
          now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'workflow.milestone_weight_suggestion' FOR UPDATE;
  cur := public.milestone_weight_suggestion_setting_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL OR p_show_difference IS NULL OR p_warn_over_100 IS NULL OR p_allow_apply IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/', 'required', 'enabled, show_difference, warn_over_100 and allow_apply are true or false.'))));
  END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings
     SET value = jsonb_build_object('enabled', p_enabled, 'show_difference', p_show_difference,
                                    'warn_over_100', p_warn_over_100, 'allow_apply', p_allow_apply, 'version', v + 1),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'workflow.milestone_weight_suggestion';
  after := public.milestone_weight_suggestion_setting_json();
  PERFORM public.log_audit_write('milestone_weight_suggestion_setting_update', 'setting',
    'workflow.milestone_weight_suggestion', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

-- The suggestion fields join the M5-2 items list. suggested_weight is the sum
-- of the counting task weights; it is advice only and is never written back.
CREATE OR REPLACE FUNCTION public.wf_milestone_weight_items(p_version integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'code', s.code, 'seq', s.seq, 'name_en', s.name_en, 'name_ar', s.name_ar, 'is_active', s.is_active,
      'counts_in_weight', s.counts_in_weight, 'weight_value', s.weight_value, 'weight_group', s.weight_group,
      'task_weight_sum', s.task_weight_sum, 'task_weight_tasks', s.task_weight_tasks,
      'suggested_weight', s.task_weight_sum,
      'suggestion_diff', round(s.task_weight_sum - CASE WHEN s.counts_in_weight THEN s.weight_value ELSE 0 END, 3),
      'suggestion_applicable', s.task_weight_tasks > 0 AND s.task_weight_sum >= 0 AND s.task_weight_sum <= 100,
      'task_weight_sum_is_100', s.task_weight_sum = 100) ORDER BY s.seq), '[]'::jsonb)
  FROM (SELECT st.*,
          (SELECT coalesce(sum(t.weight_value), 0) FROM public.task_definitions t
            WHERE t.stage_id = st.id AND t.is_active AND t.counts_in_weight) AS task_weight_sum,
          (SELECT count(*) FROM public.task_definitions t
            WHERE t.stage_id = st.id AND t.is_active AND t.counts_in_weight) AS task_weight_tasks
        FROM public.stage_definitions st
        JOIN public.workflow_definitions w ON w.id = st.workflow_id AND w.version = p_version) s;
$$;

-- Dashboard display: the latest published version's milestone weights, each
-- next to the sum of its counting task weights so the weight is never read
-- alone as if it entered the progress math (it does not).
CREATE OR REPLACE FUNCTION public.dash_milestone_weight_display() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'code', s.code, 'counts_in_weight', s.counts_in_weight,
      'weight_value', s.weight_value, 'weight_group', s.weight_group,
      'task_weight_sum', (SELECT coalesce(sum(t.weight_value), 0) FROM public.task_definitions t
                            WHERE t.stage_id = s.id AND t.is_active AND t.counts_in_weight),
      'task_weight_tasks', (SELECT count(*) FROM public.task_definitions t
                              WHERE t.stage_id = s.id AND t.is_active AND t.counts_in_weight))
      ORDER BY s.seq), '[]'::jsonb)
  FROM public.stage_definitions s
  WHERE s.is_active
    AND s.workflow_id = (SELECT id FROM public.workflow_definitions WHERE status = 'published' ORDER BY version DESC LIMIT 1);
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'milestone_weight_suggestion_setting_json()',
    'admin_save_milestone_weight_suggestion(boolean,boolean,boolean,boolean,text,integer)',
    'wf_milestone_weight_items(integer)',
    'dash_milestone_weight_display()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('milestone_weight_suggestion_applied', 'migration', '10580_milestone_weight_suggestion',
        jsonb_build_object('migration', '10580_milestone_weight_suggestion',
          'setting', 'workflow.milestone_weight_suggestion',
          'functions', ARRAY['milestone_weight_suggestion_setting_json',
                             'admin_save_milestone_weight_suggestion',
                             'wf_milestone_weight_items', 'dash_milestone_weight_display'],
          'advice_only', true, 'display_only', true),
        'Migration 10580: milestone weight suggestion (advice only) and dashboard display (C5-2).');
