-- 12731_dashboard_cache_setting (contract 0.15.12731, Master item 249): the dashboard figures cache moves
-- from the server environment to Settings. DASHBOARD_CACHE_TTL_MS (default 30 s) made GET /dashboard and the
-- portfolio rollups serve register data up to the TTL old with no screen, no audit and no way for an admin to
-- see or change it; the updated system reads the dashboard live and keeps every setting on a screen.
--
-- One typed registry key, OFF by default: dashboard.cache_ttl_seconds (int seconds, default 0 = off, live
-- reads; range 0 to 300 enforced by settings_validate_value through the one write door admin_save_setting,
-- reason + If-Match, audited). The card lives in Settings > Screens > Dashboard; the API reads the value live
-- on every request through calc_setting (dashboardCacheTtlMs), so saving 0 returns to live reads at once.
-- While on, the existing scope-keyed cache and its immediate invalidation on configuration/execution writes
-- (DashboardCacheInvalidator) are unchanged, and meta.as_of names when the figures were read.
-- No value is seeded: the registry default 0 is the value in force until an admin saves one, so an existing
-- installation turns live on upgrade and nothing an admin set is touched. No permission, role or grant
-- change; RLS on settings_registry is unchanged (9639).
-- Mirror: db/sql/12731_dashboard_cache_setting.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('dashboard.cache_ttl_seconds', 'dashboard', 'int', '0'::jsonb, 'admin_save_setting', '/settings/dashboard',
   'Dashboard figures cache TTL in seconds (migration 12731, Master item 249). 0 = off: the dashboard and the portfolio rollups read live, the default. An admin may turn it on (1 to 300 s) from Settings > Screens > Dashboard; configuration and execution writes still clear it at once, other register data shows within the TTL, and meta.as_of names when the figures were read. Replaces the DASHBOARD_CACHE_TTL_MS environment switch, which the API no longer reads.',
   'dashboard cache setting (12731): environment switch replaced by a typed registry key, off by default', now(), ARRAY['global'],
   '{"min":0,"max":300}'::jsonb,
   '{"control":"number","section":"screens/dashboard","label_en":"Dashboard cache (seconds, 0 = off)","label_ar":"ذاكرة لوحة المعلومات (ثوانٍ، 0 = متوقفة)","order":160}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"},{"surface":"api","route":"/dashboard","en":"Dashboard figures (live while off)","ar":"أرقام لوحة المعلومات (حية أثناء الإيقاف)"},{"surface":"api","route":"/portfolio/rollup","en":"Portfolio rollup figures (live while off)","ar":"أرقام تجميع المحفظة (حية أثناء الإيقاف)"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('dashboard_cache_setting_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12731, 'registered', 1, 'key', 'dashboard.cache_ttl_seconds', 'default_seconds', 0),
        'The dashboard cache TTL registered as a typed settings key, off by default (migration 12731, contract 0.15.12731, Master item 249).');
