-- 9983_pmo_pack_versions_registry_guard: the five pack settings keys of migration
-- 10300 registered in the central settings registry (9639), and the pack version
-- register classified in the data reset plan.
-- Mirror: db/sql/9983_pmo_pack_versions_registry_guard.sql (kept byte-identical).
--
-- Migration 10300 seeds reports.pack_versions_per_pack, reports.pack_compare_enabled,
-- reports.pack_archive_retention_days, reports.pack_major_change_threshold_pct and
-- reports.pack_resend_enabled, but carries no settings_registry declaration, so the
-- completeness check flags all five in in_settings_missing. The declarations cannot
-- live in 10300 itself: migration folders run in name order, so a 1xxxx number
-- replays before 9639 creates settings_registry and 9640 adds the declaration
-- columns. The number 9983 is free on main and keeps lexical order after 9640 and
-- after 10300. Each key is declared once with the exact default 10300 seeds, global
-- scope only (the readers pmo_pack_setting_int / pmo_pack_setting_bool read the
-- settings table), owner door admin_save_setting, its Settings registry screen, an
-- editor with Arabic and English labels, its audit policy and its where-used
-- consumers. No default value changes and an admin-set value is never touched.
-- Data reset: pmo_pack_versions holds the recorded snapshots of scheduled PMO
-- packs (project data, like pmo_report_runs of 9649), so it is DELETE with the
-- sites part in data_reset_plan, takes its place in data_reset_core's delete order
-- before the plan freeze rows, and the reset owner may read and delete it; the
-- same decision is written in docs/ops/data-reset.md. The immutable-version
-- trigger guards UPDATE only, so the reset delete is not blocked.
-- No permission, role or grant change beyond the reset owner's rights below; RLS
-- on settings_registry is unchanged (9639) and on pmo_pack_versions is unchanged
-- (10300). Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.pack_versions_per_pack', 'reports', 'int', '12'::jsonb, 'admin_save_setting', '/settings/registry', 'Versions kept per scheduled PMO pack; older versions are purged when a new one is recorded (migration 10300).', 'pack versions registry guard (9983): key seeded by migration 10300, declared with its seed default', now(), ARRAY['global'], '{"min":1}'::jsonb, '{"control":"number","section":"data/registry","label_en":"Pack versions kept per pack","label_ar":"إصدارات الحزمة المحفوظة لكل حزمة","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/packs","en":"Pack archive","ar":"أرشيف الحزم"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('reports.pack_compare_enabled', 'reports', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/registry', 'Version comparison between two scheduled PMO pack versions is available (migration 10300).', 'pack versions registry guard (9983): key seeded by migration 10300, declared with its seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/registry","label_en":"Pack version comparison enabled","label_ar":"تفعيل مقارنة إصدارات الحزم","order":101}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/packs","en":"Pack archive","ar":"أرشيف الحزم"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('reports.pack_archive_retention_days', 'reports', 'int', '365'::jsonb, 'admin_save_setting', '/settings/registry', 'Days a scheduled PMO pack version stays in the archive before it is purged (migration 10300).', 'pack versions registry guard (9983): key seeded by migration 10300, declared with its seed default', now(), ARRAY['global'], '{"min":1}'::jsonb, '{"control":"number","section":"data/registry","label_en":"Pack archive retention (days)","label_ar":"مدة الاحتفاظ بأرشيف الحزم (أيام)","order":102}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/packs","en":"Pack archive","ar":"أرشيف الحزم"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('reports.pack_major_change_threshold_pct', 'reports', 'int', '10'::jsonb, 'admin_save_setting', '/settings/registry', 'Percent change between two scheduled PMO pack versions that counts as a major change (migration 10300).', 'pack versions registry guard (9983): key seeded by migration 10300, declared with its seed default', now(), ARRAY['global'], '{"min":0,"max":100}'::jsonb, '{"control":"number","section":"data/registry","label_en":"Pack major change threshold (percent)","label_ar":"عتبة التغيير الجوهري في الحزمة (بالمئة)","order":103}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/packs","en":"Pack archive","ar":"أرشيف الحزم"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('reports.pack_resend_enabled', 'reports', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/registry', 'An archived scheduled PMO pack can be re-sent to its recipients (migration 10300).', 'pack versions registry guard (9983): key seeded by migration 10300, declared with its seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/registry","label_en":"Pack re-send enabled","label_ar":"تفعيل إعادة إرسال الحزمة","order":104}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/packs","en":"Pack archive","ar":"أرشيف الحزم"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset classification (0152): the recorded pack snapshots are project data,
-- deleted with the sites part, as pmo_report_runs (9649) is.
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_pack_versions''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_pack_versions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;

-- Data reset delete order: a DELETE classification alone is not enough, the
-- register must also take its place in data_reset_core's order (before the plan
-- freeze rows, as 9649 does for pmo_report_runs), or the reset refuses it.
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'',';
  hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('pmo_pack_versions' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_pack_versions'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.pmo_pack_versions TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_pack_versions_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9983, 'registered', 5,
          'reset_delete_order', jsonb_build_array('pmo_pack_versions')),
        'The five pack settings keys registered in the central registry and the pack version register classified in the data reset plan (migration 9983).');
