-- 9112_report2_settings_coverage (Report 2: A9, F5, F6, F7; F8 is #1105, opportunity 3 is #3117)
-- Mirror: db/sql/9112_report2_settings_coverage.sql (kept byte-identical).
-- Additive, read-mostly. A9 features-off defaults/status + F7 switches status badge data:
-- feature_switch_status_json() lists every boolean/enabled setting with its effective on/off
-- state and EN/AR badge labels; a missing key reports the documented default OFF.
-- F6 settings with no page (incl. SQL-only keys): settings_page_map maps key prefixes to the
-- Settings route that edits them; settings_coverage_json() lists every key in the settings
-- table with its page or sql_only=true, so the 26 SQL-only keys are named, not hidden.
-- F5 backend with no UI: backend_door_registry records API/SQL doors and their UI route
-- (NULL = no UI yet); backend_ui_coverage_json() reports the gap; admin_register_backend_door
-- keeps it current (reason + audit). Doors added by 9110/9111 are seeded honestly as no-UI.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS settings_page_map (
  key_prefix text PRIMARY KEY, page_route text NOT NULL,
  label_en text NOT NULL, label_ar text NOT NULL
);
CREATE TABLE IF NOT EXISTS backend_door_registry (
  door text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('api', 'sql', 'job')),
  ui_route text, label_en text NOT NULL, label_ar text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid
);
REVOKE ALL ON settings_page_map, backend_door_registry FROM PUBLIC;
ALTER TABLE settings_page_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings_page_map FORCE ROW LEVEL SECURITY;
ALTER TABLE backend_door_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE backend_door_registry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_page_map_definer ON settings_page_map;
CREATE POLICY settings_page_map_definer ON settings_page_map FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS backend_door_registry_definer ON backend_door_registry;
CREATE POLICY backend_door_registry_definer ON backend_door_registry FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

INSERT INTO settings_page_map (key_prefix, page_route, label_en, label_ar) VALUES
  ('integrations.', '/admin/settings/alerts/outbound', 'Outbound integrations', 'التكاملات الصادرة'),
  ('automation.', '/admin/settings/alerts/automation', 'Automation', 'الأتمتة'),
  ('relationships.', '/admin/settings/alerts/triggers', 'Register relationships', 'علاقات السجلات'),
  ('weather.', '/admin/settings/screens/weather', 'Weather', 'الطقس'),
  ('mail.', '/admin/settings/alerts/mail', 'Mail', 'البريد'),
  ('jobs.', '/admin/settings/data/schedules', 'Schedules', 'الجدولة'),
  ('files.', '/admin/settings/data/file-limits', 'Files and exports limits', 'حدود الملفات والتصدير'),
  ('gecol.', '/admin/settings/registers/gecol', 'GECOL', 'جيكول'),
  ('ui.', '/admin/settings/screens/interface', 'Interface', 'الواجهة'),
  ('dashboard.', '/admin/settings/screens/dashboard', 'Dashboard', 'لوحة المعلومات'),
  ('security.', '/admin/settings/security/alerts', 'Security', 'الأمان'),
  ('users.', '/admin/settings/security/staff', 'Users', 'المستخدمون')
ON CONFLICT (key_prefix) DO NOTHING;

INSERT INTO backend_door_registry (door, kind, ui_route, label_en, label_ar) VALUES
  ('delivery_retry', 'sql', '/admin/settings/data/health', 'Delivery retry (outbound/mail/push)', 'إعادة محاولة التسليم'),
  ('audit_fallback_json', 'sql', '/admin/settings/data/health', 'Audit fallback pending rows', 'صفوف التدقيق الاحتياطية المعلقة'),
  ('automation_health_json', 'sql', '/admin/settings/data/health', 'Automation health', 'صحة الأتمتة'),
  ('admin_set_contractor_active', 'sql', NULL, 'Contractor deactivate/reactivate', 'تعطيل/إعادة تفعيل المقاول'),
  ('relationship_orphans_json', 'sql', NULL, 'Relationship orphan report', 'تقرير العلاقات اليتيمة'),
  ('register_link_reciprocity_json', 'sql', NULL, 'One-way relationship report', 'تقرير العلاقات أحادية الاتجاه'),
  ('admin_reassign_user_work', 'sql', NULL, 'Reassign a deactivated user''s work', 'إعادة إسناد عمل مستخدم معطّل'),
  ('settings_coverage_json', 'sql', '/admin/settings/all', 'Settings page coverage', 'تغطية صفحات الإعدادات'),
  ('feature_switch_status_json', 'sql', '/admin/settings/all', 'Feature switch status badges', 'شارات حالة مفاتيح المزايا'),
  ('backend_ui_coverage_json', 'sql', '/admin/settings/all', 'Backend doors without UI', 'أبواب الخلفية بلا واجهة')
ON CONFLICT (door) DO NOTHING;

CREATE OR REPLACE FUNCTION settings_coverage_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.settings),
    'sql_only', (SELECT count(*) FROM public.settings s WHERE NOT EXISTS
      (SELECT 1 FROM public.settings_page_map m WHERE s.key LIKE m.key_prefix || '%')),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key', s.key, 'description', s.description,
        'page_route', m.page_route, 'sql_only', m.page_route IS NULL) ORDER BY s.key)
      FROM public.settings s
      LEFT JOIN LATERAL (SELECT page_route FROM public.settings_page_map
                          WHERE s.key LIKE key_prefix || '%' ORDER BY length(key_prefix) DESC LIMIT 1) m ON true),
      '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION feature_switch_status_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key', s.key, 'description', s.description,
      'on', coalesce(s.value #>> '{}', 'false') = 'true'
            OR coalesce(CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END, false),
      'badge_en', CASE WHEN coalesce(s.value #>> '{}', 'false') = 'true'
            OR coalesce(CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END, false) THEN 'On' ELSE 'Off' END,
      'badge_ar', CASE WHEN coalesce(s.value #>> '{}', 'false') = 'true'
            OR coalesce(CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END, false) THEN 'مفعّل' ELSE 'معطّل' END,
      'default', 'off',
      'page_route', (SELECT m.page_route FROM public.settings_page_map m
                     WHERE s.key LIKE m.key_prefix || '%' ORDER BY length(m.key_prefix) DESC LIMIT 1)) ORDER BY s.key)
    FROM public.settings s
    WHERE jsonb_typeof(s.value) = 'boolean' OR s.value ? 'enabled'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION backend_ui_coverage_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.backend_door_registry),
    'without_ui', (SELECT count(*) FROM public.backend_door_registry WHERE ui_route IS NULL),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.door) FROM
      (SELECT door, kind, ui_route, label_en, label_ar FROM public.backend_door_registry) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_register_backend_door(p_door text, p_kind text, p_ui_route text,
  p_label_en text, p_label_ar text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.backend_door_registry (door, kind, ui_route, label_en, label_ar, updated_at, updated_by)
  VALUES (p_door, p_kind, p_ui_route, p_label_en, p_label_ar, now(), public.app_actor())
  ON CONFLICT (door) DO UPDATE SET kind = EXCLUDED.kind, ui_route = EXCLUDED.ui_route,
    label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, updated_at = now(), updated_by = EXCLUDED.updated_by;
  PERFORM public.log_audit_write('backend_door_registered', 'backend_door', p_door, NULL,
    jsonb_build_object('kind', p_kind, 'ui_route', p_ui_route), btrim(p_reason));
  RETURN public.backend_ui_coverage_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_coverage_json()', 'feature_switch_status_json()',
    'backend_ui_coverage_json()', 'admin_register_backend_door(text,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER TABLE settings_page_map OWNER TO pmis_definer;
  ALTER TABLE backend_door_registry OWNER TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION settings_coverage_json(), feature_switch_status_json(),
      backend_ui_coverage_json(), admin_register_backend_door(text, text, text, text, text, text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.settings_page_map, public.backend_door_registry TO pmis_reset_owner;
  END IF;
END $$;

DO $$
DECLARE def text; marker text := '''local_credentials'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('settings_page_map' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' ''settings_page_map'', ''backend_door_registry'',');
  END IF;
END $$;
