-- 202612312505_run03_i18n_guard (RUN-03): the i18n guard setting (OFF) and
-- the label backfill record. Missing nav/settings keys were added in both
-- languages; the CI guard now extracts nav and settings-tab keys too.
-- /perf/settings is CORE-12 (pushed). Depends CORE-12.
-- Mirror: apps/api/prisma/migrations/202612312505_run03_i18n_guard/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('i18n.guard','ui','object',
   '{"enabled":false,"extract":["literal_t","nav_keys","settings_tab_keys"],"languages":["en","ar"]}'::jsonb,
   NULL,'/settings/screens/interface',
   'Translation guard: literal t() keys, nav keys and settings-tab section keys must exist in English and Arabic. OFF by default; CI enforces it.',
   '202612312505 RUN-03',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"screens/interface","label_en":"Translation guard","label_ar":"حارس الترجمة","order":72}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/interface","en":"Interface settings screen","ar":"شاشة إعدادات الواجهة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
