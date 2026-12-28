-- 12733_orphan_settings_wired
-- Mirror: db/sql/12733_orphan_settings_wired.sql (kept byte-identical).
-- NUMBERING: assigned locally after the cached main snapshot (12730);
-- re-check migration-reservations and open carriers at upload time.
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
