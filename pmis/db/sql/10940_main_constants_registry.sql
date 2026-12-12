-- 10940_main_constants_registry (2026-12-12): the main constants groups declared in the settings registry.
-- Mirror: db/sql/10940_main_constants_registry.sql (kept byte-identical).
-- WHAT. The five constant groups still hard-coded on main (265 fallbacks, 31 notification types, 260 messages,
-- RAG bands and timers) are declared once as registry keys constants.* with bilingual editors, full settings
-- (enabled/override off by default, notify_on_change off, central-notification channels empty) and their
-- audited inventory counts. Consumers read through settings_resolve / main_constants_json() and migrate group
-- by group at merge order; nothing changes behaviour while override stays off. No table, permission or role.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('constants.fallbacks','constants','object','{"enabled":false,"override":false,"notify_on_change":false,"channels":[],"inventory_count":265}'::jsonb,'admin_save_setting','/settings/registry','Main fallback constants (265 audited): declared here, override off by default.','main constants registry (10940)',now(),ARRAY['global'],'{"required_keys":["enabled","override"]}'::jsonb,'{"control":"json","section":"data/registry","label_en":"Main fallback constants","label_ar":"ثوابت الاحتياط في main","order":200}'::jsonb,'{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('constants.notifications','constants','object','{"enabled":false,"override":false,"notify_on_change":false,"channels":[],"inventory_count":31}'::jsonb,'admin_save_setting','/settings/registry','Notification type constants (31 audited): the central notifications unit stays the one sender; channels are chosen there.','main constants registry (10940)',now(),ARRAY['global'],'{"required_keys":["enabled","override"]}'::jsonb,'{"control":"json","section":"data/registry","label_en":"Notification type constants","label_ar":"ثوابت أنواع الإشعارات","order":201}'::jsonb,'{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/alerts/policy","en":"Central notifications","ar":"الإشعارات المركزية"}]'::jsonb),
  ('constants.messages','constants','object','{"enabled":false,"override":false,"notify_on_change":false,"channels":[],"inventory_count":260}'::jsonb,'admin_save_setting','/settings/registry','Message constants (260 audited): declared here for the label engine to consume.','main constants registry (10940)',now(),ARRAY['global'],'{"required_keys":["enabled","override"]}'::jsonb,'{"control":"json","section":"data/registry","label_en":"Message constants","label_ar":"ثوابت الرسائل","order":202}'::jsonb,'{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('constants.rag','constants','object','{"enabled":false,"override":false,"notify_on_change":false,"channels":[],"bands":["green","amber","red","grey"]}'::jsonb,'admin_save_setting','/settings/registry','RAG band constants: one declaration; scoring profiles keep their own bands until they consume this.','main constants registry (10940)',now(),ARRAY['global'],'{"required_keys":["enabled","override"]}'::jsonb,'{"control":"json","section":"data/registry","label_en":"RAG constants","label_ar":"ثوابت RAG","order":203}'::jsonb,'{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('constants.timers','constants','object','{"enabled":false,"override":false,"notify_on_change":false,"channels":[]}'::jsonb,'admin_save_setting','/settings/registry','Timer constants: declared here; the one scheduler reads them when override is enabled.','main constants registry (10940)',now(),ARRAY['global'],'{"required_keys":["enabled","override"]}'::jsonb,'{"control":"json","section":"data/registry","label_en":"Timer constants","label_ar":"ثوابت المؤقتات","order":204}'::jsonb,'{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.main_constants_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key', r.key, 'label_en', r.editor ->> 'label_en', 'label_ar', r.editor ->> 'label_ar',
      'default', r.default_value,
      'value', coalesce((SELECT s.value FROM public.settings s WHERE s.key = r.key), r.default_value),
      'override', coalesce(((SELECT s.value FROM public.settings s WHERE s.key = r.key) ->> 'override')::boolean, false))
    ORDER BY r.key) FROM public.settings_registry r WHERE r.group_name = 'constants'), '[]'::jsonb));
END $$;
DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.main_constants_json() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.main_constants_json() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.main_constants_json() TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.main_constants_json() TO pmis_app';
  END IF;
END $$;
