-- 7230_jira_sync (contract 0.15.7230, FT-42): the Jira sync, off by default.
-- Mirror: apps/api/prisma/migrations/7230_jira_sync/migration.sql (kept identical).
--
-- FT-42 has no written spec; this default reading is stated in the PR: a one-way inbound mirror of the issues of one configured Jira project, so
-- Jira state shows next to the programme's own work. The connection (base URL, user, API token, project key) comes from the environment, never the
-- database. The Settings > System values group `jira` only switches and tunes the sync: jira.enabled (bool, default false),
-- jira.sync_interval_minutes (5 to 1440, default 60), jira.max_items_per_run (1 to 200, default 50).
--   1. system_values_catalogue(): the three `jira` keys added (the 2785 pattern; later groups only add rows to the catalogue).
--   2. jira_issues: the mirror table, a copy of external data. RLS on with no policy, and no grant on it (closed to every non-owner role): reads go through jira_issues_json()
--      (admin.settings view), writes through jira_mirror_upsert(jsonb) (the sync job). All definer-owned, closed to PUBLIC, open to pmis_app.
--   3. jira_sync_info_json(): the mirror count and the last sync time, for the status door (admin.settings view).
--   4. The data reset (0152) deletes the mirror with the sites part, the site_weather decision of 5067: a cache of external data.
--   (the body also lists the `erp` group of the sibling sync migration, so whichever of the two applies last keeps both groups)
-- Adds no trigger (the trigger budget stays), no role, no permission key, no grant on data tables.

CREATE OR REPLACE FUNCTION system_values_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT '[
    {"group": "timing", "key": "invitations.expiry_hours", "kind": "int", "min": 1, "max": 720, "default": 72},
    {"group": "timing", "key": "drafts.retention_days", "kind": "int", "min": 1, "max": 365, "default": 30},
    {"group": "timing", "key": "dashboard.snapshot_catchup_days", "kind": "int", "min": 1, "max": 31, "default": 7},
    {"group": "timing", "key": "mail.retry_minutes", "kind": "int_list", "min": 1, "max": 1440, "min_items": 1, "max_items": 10, "default": [1, 5, 15, 60, 240]},
    {"group": "jira", "key": "jira.enabled", "kind": "bool", "default": false},
    {"group": "jira", "key": "jira.sync_interval_minutes", "kind": "int", "min": 5, "max": 1440, "default": 60},
    {"group": "jira", "key": "jira.max_items_per_run", "kind": "int", "min": 1, "max": 200, "default": 50},
    {"group": "erp", "key": "erp.enabled", "kind": "bool", "default": false},
    {"group": "erp", "key": "erp.sync_interval_minutes", "kind": "int", "min": 5, "max": 1440, "default": 60},
    {"group": "erp", "key": "erp.max_items_per_run", "kind": "int", "min": 1, "max": 500, "default": 100}
  ]'::jsonb
$$;

CREATE TABLE public.jira_issues (
  issue_key text PRIMARY KEY,
  project_key text NOT NULL,
  summary text NOT NULL,
  status text NOT NULL,
  assignee text,
  jira_updated_at timestamptz NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.jira_issues OWNER TO pmis_definer;
REVOKE ALL ON public.jira_issues FROM PUBLIC;
ALTER TABLE public.jira_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jira_issues FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON public.jira_issues FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

/** Reads: the mirrored issues, newest first (admin.settings view). */
CREATE FUNCTION public.jira_issues_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'issue_key', i.issue_key, 'project_key', i.project_key, 'summary', i.summary, 'status', i.status,
    'assignee', i.assignee, 'jira_updated_at', i.jira_updated_at, 'synced_at', i.synced_at
  ) ORDER BY i.jira_updated_at DESC), '[]'::jsonb) INTO items FROM public.jira_issues i;
  RETURN jsonb_build_object('items', items, 'count', jsonb_array_length(items));
END
$$;

/** The status door: the mirror count and the last sync time (admin.settings view). */
CREATE FUNCTION public.jira_sync_info_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; last_at timestamptz;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT count(*), max(synced_at) INTO n, last_at FROM public.jira_issues;
  RETURN jsonb_build_object('count', n, 'last_synced_at', last_at);
END
$$;

/** The sync job write: upsert the issues of one fetch. Returns the number of rows written. Not audited row by row; the job_runs row is the record. */
CREATE FUNCTION public.jira_mirror_upsert(p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; n int := 0;
BEGIN
  -- grant-gate: called only by the Jira sync job with the issue rows it just read; the tables are read-only to the app role and the sync is off by default
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the Jira sync job writes the issue mirror.')); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.jira_issues (issue_key, project_key, summary, status, assignee, jira_updated_at)
    VALUES (e ->> 'issue_key', e ->> 'project_key', e ->> 'summary', e ->> 'status', e ->> 'assignee', (e ->> 'jira_updated_at')::timestamptz)
    ON CONFLICT (issue_key) DO UPDATE SET
      project_key = EXCLUDED.project_key, summary = EXCLUDED.summary, status = EXCLUDED.status,
      assignee = EXCLUDED.assignee, jira_updated_at = EXCLUDED.jira_updated_at, synced_at = clock_timestamp();
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['system_values_catalogue()', 'jira_issues_json()', 'jira_sync_info_json()', 'jira_mirror_upsert(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- The data reset (0152) refuses a table without a decision; the mirror is a cache of external data and goes with the sites part, the site_weather
-- decision of 5067. data_reset_plan() and data_reset_core() are accumulating functions: patched in place and idempotently (0887 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''jira_issues''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''jira_issues'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''jira_issues''' IN def) = 0 THEN
    IF position('''site_weather''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found'; END IF;
    def := replace(def, '''site_weather'', ', '''site_weather'', ''jira_issues'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.jira_issues TO pmis_reset_owner;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'jira_issues' AND policyname = 'jira_issues_reset') THEN
    CREATE POLICY jira_issues_reset ON public.jira_issues FOR ALL TO pmis_reset_owner USING (true) WITH CHECK (true);
  END IF;
END $$;
