-- 3090_widget_registry: one shared registry of the widgets and KPIs of the dashboard, the Data hub and the Finance hub (ENG-26).
-- Mirror: apps/api/prisma/migrations/3090_widget_registry/migration.sql (kept identical).
--
-- WHAT. A read-only registry that lists, in one shape, what was spread over five places: the dashboard cards and KPI thresholds
-- (dashboard_settings_catalogue), the custom metric widgets (setting dashboard.custom_widgets), the discipline KPI tiles, and the widget
-- ids of the Data hub and the Finance hub. Each entry: code, kind (card | kpi | tile | custom | hub_widget), surface, labels, the register it
-- reads (custom widgets only) and where it is defined. A switch (setting dashboard.widget_registry, OFF by default, System Admin, reason,
-- If-Match, audited) turns the shared engine on in the web app. OFF: no screen changes. The registry never stores data of any register and
-- adds no table, no policy and no permission: it reads labels and codes the dashboard already shows to every dashboard reader.
--
-- Functions: widget_registry_enabled(), widget_registry_json(), admin_save_widget_registry(boolean, text, integer).

CREATE OR REPLACE FUNCTION widget_registry_enabled() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'dashboard.widget_registry'), false)
$$;

CREATE OR REPLACE FUNCTION widget_registry_entries() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  WITH cat AS (SELECT public.dashboard_settings_catalogue() AS c),
  custom AS (
    SELECT coalesce(jsonb_object_agg(i ->> 'code', i ->> 'register_key'), '{}'::jsonb) AS m
    FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) i
    WHERE s.key = 'dashboard.custom_widgets'
  ),
  cards AS (
    SELECT jsonb_build_object('code', x ->> 'code', 'kind', CASE WHEN (x ->> 'code') LIKE 'custom\_%' THEN 'custom' ELSE 'card' END,
             'surface', 'dashboard', 'label_en', x ->> 'label_en', 'label_ar', x ->> 'label_ar',
             'register_key', (SELECT m ->> (x ->> 'code') FROM custom), 'metric_key', NULL, 'defined_in', 'dashboard_settings_catalogue') AS e, 1 AS g, ord
    FROM cat, jsonb_array_elements(cat.c -> 'cards') WITH ORDINALITY AS t(x, ord)
  ),
  kpis AS (
    SELECT jsonb_build_object('code', x ->> 'code', 'kind', 'kpi', 'surface', 'dashboard', 'label_en', x ->> 'label_en', 'label_ar', x ->> 'label_ar',
             'unit', x ->> 'unit', 'register_key', NULL, 'metric_key', x ->> 'code', 'defined_in', 'dashboard_settings_catalogue') AS e, 2 AS g, ord
    FROM cat, jsonb_array_elements(cat.c -> 'kpis') WITH ORDINALITY AS t(x, ord)
  ),
  tiles AS (
    SELECT jsonb_build_object('code', v.code, 'kind', 'tile', 'surface', 'dashboard', 'label_en', v.en, 'label_ar', v.ar,
             'register_key', v.reg, 'metric_key', v.code, 'defined_in', 'web dashboardKpis') AS e, 3 AS g, v.ord
    FROM (VALUES (1, 'design', 'Design', 'التصميم', NULL), (2, 'procurement', 'Procurement', 'المشتريات', 'procurement'),
                 (3, 'civil', 'Civil', 'المدني', NULL), (4, 'te', 'TE', 'التركيبات', NULL), (5, 'handover', 'Handover', 'التسليم', NULL),
                 (6, 'power', 'Power readiness', 'جاهزية الكهرباء', 'gecol'), (7, 'fiber', 'Fiber readiness', 'جاهزية الألياف', 'hlc')) AS v(ord, code, en, ar, reg)
  ),
  hubs AS (
    SELECT jsonb_build_object('code', v.code, 'kind', 'hub_widget', 'surface', v.surface, 'label_en', v.en, 'label_ar', v.ar,
             'register_key', NULL, 'metric_key', NULL, 'defined_in', 'web ' || v.surface || ' hub') AS e, 4 AS g, v.ord
    FROM (VALUES (1, 'data_hub', 'batches', 'Batches needing action', 'دفعات تحتاج إجراء'), (2, 'data_hub', 'template_changes', 'Template changes', 'تغييرات القوالب'),
                 (3, 'data_hub', 'recent', 'Recent uploads and exports', 'آخر عمليات الرفع والتصدير'), (4, 'data_hub', 'health', 'Data health', 'سلامة البيانات'),
                 (5, 'data_hub', 'admin', 'Admin', 'الإدارة'),
                 (6, 'finance_hub', 'advances', 'Financial advances', 'العهد المالية'), (7, 'finance_hub', 'invoices', 'Invoices', 'الفواتير'),
                 (8, 'finance_hub', 'controls', 'Finance controls', 'ضوابط المالية'), (9, 'finance_hub', 'budget', 'Budget and cost', 'الميزانية والتكلفة'),
                 (10, 'finance_hub', 'outstanding', 'Money in the field', 'المال في الميدان'), (11, 'finance_hub', 'links', 'Quick links', 'روابط سريعة'),
                 (12, 'finance_hub', 'templates', 'Templates', 'القوالب')) AS v(ord, surface, code, en, ar)
  )
  SELECT coalesce(jsonb_agg(e ORDER BY g, ord), '[]'::jsonb)
  FROM (SELECT e, g, ord FROM cards UNION ALL SELECT e, g, ord FROM kpis UNION ALL SELECT e, g, ord FROM tiles UNION ALL SELECT e, g, ord FROM hubs) u
$$;

CREATE OR REPLACE FUNCTION widget_registry_json() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', public.widget_registry_enabled(),
           'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'dashboard.widget_registry'), 0),
           'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'dashboard.widget_registry'),
           'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'dashboard.widget_registry'),
           'entries', public.widget_registry_entries()));
END $$;

CREATE OR REPLACE FUNCTION admin_save_widget_registry(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE cur jsonb; v int; before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'widget registry: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.')))); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.widget_registry' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'dashboard.widget_registry';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce((cur ->> 'enabled')::boolean, false) IS NOT DISTINCT FROM p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before := jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('dashboard.widget_registry', jsonb_build_object('version', v + 1, 'enabled', p_enabled),
          'Shared widget and KPI registry (migration 3090). Off by default: every screen keeps its own definitions.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('widget_registry_update', 'setting', 'dashboard.widget_registry', before,
    jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('enabled', p_enabled, 'version', v + 1, 'updated_at', now(), 'updated_by', public.app_actor());
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['widget_registry_enabled()', 'widget_registry_entries()', 'widget_registry_json()', 'admin_save_widget_registry(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION widget_registry_json(), admin_save_widget_registry(boolean,text,integer) TO pmis_app;
  END IF;
END $$;
