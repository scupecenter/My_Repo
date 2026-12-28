-- 9999999_orphan_settings_wired
-- Mirror: db/sql/9999999_orphan_settings_wired.sql (kept byte-identical).
-- NUMBERING: renumbered from 12733 on 2026-12-28 in the union with main
-- 6da8fde545bb: 12733 sorts lexicographically before 9639_settings_registry
-- and 9938_engine_settings_registry, so public.settings_registry did not
-- exist when it ran on a fresh database (CI migration probe, literal
-- error). 9999999 sorts after 9999998_workspace_external_name and was
-- verified free in this tree and in migration-reservations.md.
--
-- search.unified_completion and platform.integration_test_matrix were
-- registered editable but inert (9938 header admitted no stored value was
-- read). The same change wires production readers:
-- GET /engines/search/coverage and POST /engines/search/expand read the
-- stored search.unified_completion; POST
-- /engines/platform/test-matrix/evaluate reads the stored
-- platform.integration_test_matrix. The registry rows stop claiming
-- inertness and name their consumers.
UPDATE public.settings_registry
   SET description = 'Unified search completion: required-corpus coverage, admin Arabic/English synonym groups, per-corpus weights, merged-hit cap and region-scope enforcement above the search engine. Off by default; while on, GET /engines/search/coverage and POST /engines/search/expand apply the stored value.',
       updated_at = now()
 WHERE key = 'search.unified_completion';
UPDATE public.settings_registry
   SET description = 'Platform integration test matrix: required areas and scenarios (empty means the complete platform set) and the pass coverage threshold, with an entry/exit decision that requires an exact head. Off by default; while on, POST /engines/platform/test-matrix/evaluate applies the stored value to a reported run.',
       updated_at = now()
 WHERE key = 'platform.integration_test_matrix';

-- Kill Switch + Dry-Run (items 334/335 small points, decision 783): one
-- explicit pair of switches for every engine side effect. Kill switch ON
-- stops engine emission/drain consumers; dry-run ON makes consumers
-- report instead of write. Both OFF by default; stored in the one
-- settings table, declared in settings_registry, read through the two
-- functions below and GET /engines/switches. No parallel store.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('engines.kill_switch', '{"enabled": false}'::jsonb,
   'Engines kill switch: while enabled, engine consumers stop emitting and draining side effects.', now()),
  ('engines.dry_run', '{"enabled": false}'::jsonb,
   'Engines dry-run: while enabled, engine consumers report what they would do and write nothing.', now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.engines_kill_switch_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings
                    WHERE key = 'engines.kill_switch'), false)
$$;
CREATE OR REPLACE FUNCTION public.engines_dry_run_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings
                    WHERE key = 'engines.dry_run'), false)
$$;
REVOKE ALL ON FUNCTION public.engines_kill_switch_on() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.engines_dry_run_on() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.engines_kill_switch_on() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.engines_dry_run_on() TO pmis_app;
  END IF;
END $$;

-- Env closure (items 334/335, Gemini 100% coding closure): the functional
-- values that still lived in process.env move to settings_registry with
-- Arabic/English labels and validation, each with a production consumer:
--   engines.background_tick  -> Ai48Store.backgroundTick (per-group disable,
--                               replacing AI48_TICK_DISABLED/PLC22_TICK_DISABLED)
--   ai.actions.operator_lock -> aiActionsEnvLock via OpsLimitsService refresh
--                               (replacing AI_ACTIONS_ENV_LOCK /
--                               AI_ACTIONS_COST_CAP_PER_DAY /
--                               AI_ACTIONS_CIRCUIT_BREAKER as the functional
--                               value; the operator env stays narrowing-only)
--   engines.kill_switch / engines.dry_run -> Ai48Store.backgroundTick and
--                               GET /engines/switches (declared here; the
--                               settings rows and reader functions are above)
-- Secret/infrastructure values (encryption keys, database/storage/mail
-- connections, trust-anchor paths, binary paths) are NOT registry values:
-- loadConfig is their one reader and common/infra-env.ts the documented
-- standalone-CLI exception; unification-baseline.json processEnvFiles is
-- empty and processEnvInfraExceptions names exactly those two files.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('engines.background_tick', '{"disabled_groups": []}'::jsonb,
   'Background tick disable list: surface groups named here (or *) never run their background trigger tick.', now()),
  ('ai.actions.operator_lock', '{"restricted": false, "circuit_open": false, "cost_cap_per_day": null}'::jsonb,
   'AI actions operator lock: restricted or an open circuit forces suggest-only; cost_cap_per_day caps daily auto-execution cost (null = no cap).', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('engines.kill_switch', 'engines', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/registry',
   'Engines kill switch: while enabled, engine consumers stop emitting and draining side effects (background trigger tick included). Off by default.',
   'orphan settings wired (9999999): env closure, consumer Ai48Store.backgroundTick + GET /engines/switches', now(), ARRAY['global'],
   '{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"engines/switches","label_en":"Engines kill switch","label_ar":"مفتاح إيقاف المحركات","order":10}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"/engines/switches","en":"Engine switches state","ar":"حالة مفاتيح المحركات"},{"surface":"job","route":"background_tick","en":"Background trigger tick","ar":"نبضة مشغلات الخلفية"}]'::jsonb),
  ('engines.dry_run', 'engines', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/registry',
   'Engines dry-run: while enabled, engine consumers report what they would do and write nothing (background trigger tick included). Off by default.',
   'orphan settings wired (9999999): env closure, consumer Ai48Store.backgroundTick + GET /engines/switches', now(), ARRAY['global'],
   '{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"engines/switches","label_en":"Engines dry-run","label_ar":"التشغيل التجريبي للمحركات","order":11}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"/engines/switches","en":"Engine switches state","ar":"حالة مفاتيح المحركات"},{"surface":"job","route":"background_tick","en":"Background trigger tick","ar":"نبضة مشغلات الخلفية"}]'::jsonb),
  ('engines.background_tick', 'engines', 'object', '{"disabled_groups": []}'::jsonb, 'admin_save_setting', '/settings/registry',
   'Background tick disable list: surface groups named in disabled_groups (or * for all) never run their background trigger tick. Replaces the AI48_TICK_DISABLED and PLC22_TICK_DISABLED environment flags. Empty by default; at most 100 group names, each a group code.',
   'orphan settings wired (9999999): env closure, consumer Ai48Store.backgroundTick', now(), ARRAY['global'],
   '{"required_keys":["disabled_groups"]}'::jsonb,
   '{"control":"json","section":"engines/switches","label_en":"Background tick disabled groups","label_ar":"مجموعات نبضة الخلفية المعطلة","order":12}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"job","route":"background_tick","en":"Background trigger tick","ar":"نبضة مشغلات الخلفية"}]'::jsonb),
  ('ai.actions.operator_lock', 'ai', 'object', '{"restricted": false, "circuit_open": false, "cost_cap_per_day": null}'::jsonb, 'admin_save_setting', '/settings/registry',
   'AI actions operator lock: restricted or circuit_open forces every capability to suggest-only; cost_cap_per_day (0 to 1000000000, null = no cap) stops auto execution past the daily cost cap. Replaces the AI_ACTIONS_ENV_LOCK, AI_ACTIONS_COST_CAP_PER_DAY and AI_ACTIONS_CIRCUIT_BREAKER environment values as the functional setting; the operator environment remains a narrowing-only override.',
   'orphan settings wired (9999999): env closure, consumer aiActionsEnvLock via OpsLimitsService refresh', now(), ARRAY['global'],
   '{"required_keys":["restricted","circuit_open","cost_cap_per_day"]}'::jsonb,
   '{"control":"json","section":"ai/actions","label_en":"AI actions operator lock","label_ar":"قفل مشغّل إجراءات الذكاء الاصطناعي","order":13}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"/ai/actions","en":"AI action mode decision","ar":"قرار وضع إجراء الذكاء الاصطناعي"}]'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
  default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
  screen = EXCLUDED.screen, description = EXCLUDED.description,
  source = EXCLUDED.source, updated_at = now(), scopes = EXCLUDED.scopes,
  validation = EXCLUDED.validation, editor = EXCLUDED.editor,
  audit_policy = EXCLUDED.audit_policy, consumers = EXCLUDED.consumers;

-- Dashboard cache TTL (env closure, same 9999999): the last functional
-- tuning value in the loadConfig schema (DASHBOARD_CACHE_TTL_MS) moves to
-- settings_registry; OpsLimitsService refresh applies it to
-- DashboardCacheService. 0 turns the cache off; default 30000 ms.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('dashboard.cache_ttl_ms', '{"ttl_ms": 30000}'::jsonb,
   'Dashboard figures cache TTL in milliseconds (0 turns the cache off).', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('dashboard.cache_ttl_ms', 'dashboard', 'object', '{"ttl_ms": 30000}'::jsonb, 'admin_save_setting', '/settings/registry',
   'Dashboard figures cache TTL: ttl_ms 0 to 3600000 (0 turns the cache off, 30000 by default). Replaces the DASHBOARD_CACHE_TTL_MS environment value.',
   'orphan settings wired (9999999): env closure, consumer DashboardCacheService via OpsLimitsService refresh', now(), ARRAY['global'],
   '{"required_keys":["ttl_ms"]}'::jsonb,
   '{"control":"json","section":"dashboard/cache","label_en":"Dashboard cache TTL (ms)","label_ar":"مدة ذاكرة لوحة المؤشرات (مللي ثانية)","order":14}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
   '[{"surface":"api","route":"/dashboard","en":"Dashboard figures cache","ar":"ذاكرة أرقام لوحة المؤشرات"}]'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
  default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
  screen = EXCLUDED.screen, description = EXCLUDED.description,
  source = EXCLUDED.source, updated_at = now(), scopes = EXCLUDED.scopes,
  validation = EXCLUDED.validation, editor = EXCLUDED.editor,
  audit_policy = EXCLUDED.audit_policy, consumers = EXCLUDED.consumers;
