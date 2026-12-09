-- 7231_erp_sync (contract 0.15.7231, FT-34): the ERP sync, off by default.
-- Mirror: apps/api/prisma/migrations/7231_erp_sync/migration.sql (kept identical).
--
-- FT-34 has no written spec; this default reading is stated in the PR: a one-way inbound mirror of the item master of one configured ERP
-- (materials and equipment with the quantity on hand), so the warehouse screens can see ERP stock next to their own. The connection
-- (base URL, API token) comes from the environment, never the database. The Settings > System values group `erp` only switches and tunes
-- the sync: erp.enabled (bool, default false), erp.sync_interval_minutes (5 to 1440, default 60), erp.max_items_per_run (1 to 500, default 100).
--   1. system_values_catalogue(): the three `erp` keys added (the 2785 pattern; later groups only add rows to the catalogue).
--   2. erp_items: the mirror table, a copy of external data. RLS on with no policy, and no grant on it (closed to every non-owner role): reads go through erp_items_json()
--      (admin.settings view), writes through erp_mirror_upsert(jsonb) (the sync job). All definer-owned, closed to PUBLIC, open to pmis_app.
--   3. erp_sync_info_json(): the mirror count and the last sync time, for the status door (admin.settings view).
--   4. The data reset (0152) deletes the mirror with the sites part, the site_weather decision of 5067: a cache of external data.
--   (the body also lists the `jira` group of the sibling sync migration, so whichever of the two applies last keeps both groups)
-- Adds no trigger (the trigger budget stays), no role, no permission key, no grant on data tables.

CREATE OR REPLACE FUNCTION system_values_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT '[
    {"group": "timing", "key": "invitations.expiry_hours", "kind": "int", "min": 1, "max": 720, "default": 72},
    {"group": "timing", "key": "drafts.retention_days", "kind": "int", "min": 1, "max": 365, "default": 30},
    {"group": "timing", "key": "dashboard.snapshot_catchup_days", "kind": "int", "min": 1, "max": 31, "default": 7},
    {"group": "timing", "key": "mail.retry_minutes", "kind": "int_list", "min": 1, "max": 1440, "min_items": 1, "max_items": 10, "default": [1, 5, 15, 60, 240]},
    {"group": "erp", "key": "erp.enabled", "kind": "bool", "default": false},
    {"group": "erp", "key": "erp.sync_interval_minutes", "kind": "int", "min": 5, "max": 1440, "default": 60},
    {"group": "erp", "key": "erp.max_items_per_run", "kind": "int", "min": 1, "max": 500, "default": 100},
    {"group": "jira", "key": "jira.enabled", "kind": "bool", "default": false},
    {"group": "jira", "key": "jira.sync_interval_minutes", "kind": "int", "min": 5, "max": 1440, "default": 60},
    {"group": "jira", "key": "jira.max_items_per_run", "kind": "int", "min": 1, "max": 200, "default": 50}
  ]'::jsonb
$$;

CREATE TABLE public.erp_items (
  item_code text PRIMARY KEY,
  name text NOT NULL,
  unit text,
  quantity_on_hand numeric,
  erp_updated_at timestamptz NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.erp_items OWNER TO pmis_definer;
REVOKE ALL ON public.erp_items FROM PUBLIC;
ALTER TABLE public.erp_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_items FORCE ROW LEVEL SECURITY;

/** Reads: the mirrored items, by code (admin.settings view). */
CREATE FUNCTION public.erp_items_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'item_code', i.item_code, 'name', i.name, 'unit', i.unit,
    'quantity_on_hand', i.quantity_on_hand, 'erp_updated_at', i.erp_updated_at, 'synced_at', i.synced_at
  ) ORDER BY i.item_code), '[]'::jsonb) INTO items FROM public.erp_items i;
  RETURN jsonb_build_object('items', items, 'count', jsonb_array_length(items));
END
$$;

/** The status door: the mirror count and the last sync time (admin.settings view). */
CREATE FUNCTION public.erp_sync_info_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; last_at timestamptz;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT count(*), max(synced_at) INTO n, last_at FROM public.erp_items;
  RETURN jsonb_build_object('count', n, 'last_synced_at', last_at);
END
$$;

/** The sync job write: upsert the items of one fetch. Returns the number of rows written. Not audited row by row; the job_runs row is the record. */
CREATE FUNCTION public.erp_mirror_upsert(p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; n int := 0;
BEGIN
  -- grant-gate: called only by the ERP sync job with the item rows it just read; the tables are read-only to the app role and the sync is off by default
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job writes the item mirror.')); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.erp_items (item_code, name, unit, quantity_on_hand, erp_updated_at)
    VALUES (e ->> 'item_code', e ->> 'name', e ->> 'unit', (e ->> 'quantity_on_hand')::numeric, (e ->> 'erp_updated_at')::timestamptz)
    ON CONFLICT (item_code) DO UPDATE SET
      name = EXCLUDED.name, unit = EXCLUDED.unit, quantity_on_hand = EXCLUDED.quantity_on_hand,
      erp_updated_at = EXCLUDED.erp_updated_at, synced_at = clock_timestamp();
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['system_values_catalogue()', 'erp_items_json()', 'erp_sync_info_json()', 'erp_mirror_upsert(jsonb)'] LOOP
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
  IF position('''erp_items''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''erp_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''erp_items''' IN def) = 0 THEN
    IF position('''site_weather''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found'; END IF;
    def := replace(def, '''site_weather'', ', '''site_weather'', ''erp_items'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.erp_items TO pmis_reset_owner;
