-- Wave 0 DOM-34: perf settings lived in ai48_settings (dropped by
-- 99999981) and the settings coverage doors never landed, so
-- /perf/settings, /perf/export and /settings/coverage returned 500.
-- Perf now uses the one unified domain store (domain 'ai48', key
-- 'perf.ui', exactly where 99999981 migrated the rows); coverage doors
-- read the one settings registry and a backend-door registry table.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.perf_settings_resolve(p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_resolve('ai48', 'admin.settings', 'perf.ui', p_project)
$$;
CREATE OR REPLACE FUNCTION public.perf_settings_save(p_scope text, p_scope_id text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_save('ai48', 'admin.settings', p_scope, p_scope_id, 'perf.ui', p_value, p_reason)
$$;
CREATE OR REPLACE FUNCTION public.perf_settings_rollback(p_scope text, p_scope_id text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_rollback('ai48', 'admin.settings', p_scope, p_scope_id, 'perf.ui', p_to_version, p_reason)
$$;

CREATE TABLE IF NOT EXISTS public.backend_door_registry (
  door text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('api','sql','job')),
  ui_route text,
  label_en text NOT NULL,
  label_ar text NOT NULL,
  reason text NOT NULL,
  registered_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (door, kind)
);
ALTER TABLE public.backend_door_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backend_door_registry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_door_registry_definer ON public.backend_door_registry;
CREATE POLICY backend_door_registry_definer ON public.backend_door_registry
  FOR ALL TO sham_definer, pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_seed_write ON public.backend_door_registry;
CREATE POLICY rls_seed_write ON public.backend_door_registry FOR ALL
  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_definer, pmis_definer
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
REVOKE ALL ON public.backend_door_registry FROM PUBLIC, sham_app, pmis_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.backend_door_registry TO sham_definer, pmis_definer;

CREATE OR REPLACE FUNCTION public.feature_switch_status_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings coverage: admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'key', r.key, 'description', r.description,
      'on', coalesce((SELECT (s.value)::text FROM public.settings s WHERE s.key = r.key), r.default_value::text) IN ('true','"on"','1'),
      'badge_en', CASE WHEN coalesce((SELECT (s.value)::text FROM public.settings s WHERE s.key = r.key), r.default_value::text) IN ('true','"on"','1') THEN 'On' ELSE 'Off' END,
      'badge_ar', CASE WHEN coalesce((SELECT (s.value)::text FROM public.settings s WHERE s.key = r.key), r.default_value::text) IN ('true','"on"','1') THEN 'مفعّل' ELSE 'معطّل' END,
      'default', r.default_value::text) ORDER BY r.key)
    FROM public.settings_registry r
    WHERE r.kind IN ('boolean','bool','switch') OR r.editor ->> 'control' IN ('switch','toggle')), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.settings_coverage_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE total int; sql_only int; items jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings coverage: admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*), count(*) FILTER (WHERE screen IS NULL OR screen = 'no screen'),
         coalesce(jsonb_agg(jsonb_build_object('key', key, 'description', description,
           'page_route', NULLIF(screen, 'no screen'),
           'sql_only', screen IS NULL OR screen = 'no screen') ORDER BY key), '[]'::jsonb)
    INTO total, sql_only, items FROM public.settings_registry;
  RETURN jsonb_build_object('total', total, 'sql_only', sql_only, 'items', items);
END $$;

CREATE OR REPLACE FUNCTION public.backend_ui_coverage_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE total int; without_ui int; items jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings coverage: admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*), count(*) FILTER (WHERE ui_route IS NULL),
         coalesce(jsonb_agg(jsonb_build_object('door', door, 'kind', kind, 'ui_route', ui_route,
           'label_en', label_en, 'label_ar', label_ar) ORDER BY door, kind), '[]'::jsonb)
    INTO total, without_ui, items FROM public.backend_door_registry;
  RETURN jsonb_build_object('total', total, 'without_ui', without_ui, 'items', items);
END $$;

CREATE OR REPLACE FUNCTION public.admin_register_backend_door(p_door text, p_kind text, p_ui_route text, p_label_en text, p_label_ar text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'settings coverage: edit on admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.backend_door_registry (door, kind, ui_route, label_en, label_ar, reason, registered_by)
  VALUES (p_door, p_kind, NULLIF(p_ui_route, ''), p_label_en, p_label_ar, p_reason, public.app_actor())
  ON CONFLICT (door, kind) DO UPDATE SET ui_route = EXCLUDED.ui_route, label_en = EXCLUDED.label_en,
    label_ar = EXCLUDED.label_ar, reason = EXCLUDED.reason, registered_by = EXCLUDED.registered_by, updated_at = now();
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('backend_door_registered', 'backend_door', p_kind || ':' || p_door, public.app_actor(),
          jsonb_build_object('door', p_door, 'kind', p_kind, 'ui_route', NULLIF(p_ui_route, '')),
          p_reason, 'admin.settings', 'api');
  RETURN public.backend_ui_coverage_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.perf_settings_resolve(text)', 'public.perf_settings_save(text,text,jsonb,text)',
    'public.perf_settings_rollback(text,text,int,text)', 'public.feature_switch_status_json()',
    'public.settings_coverage_json()', 'public.backend_ui_coverage_json()',
    'public.admin_register_backend_door(text,text,text,text,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
