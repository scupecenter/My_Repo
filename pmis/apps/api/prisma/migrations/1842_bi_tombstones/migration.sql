-- ---------------------------------------------------------------------------------------------------------------------
-- 1842_bi_tombstones: a small generic tombstone table for the BI feed's deletions story (docs/spec/bi-feed-sync.md), with region RLS.
-- Mirror: db/sql/1842_bi_tombstones.sql (kept identical to prisma/migrations/1842_bi_tombstones/migration.sql). Stacked on 1821.
-- One row per deleted thing: the dataset key, the source's own stable row key, the region (or is_global) and when it went.
-- A source records a deletion through bi_tombstone_record(); a `<key>__deletes` companion dataset reads through bi_tombstones_read(),
-- which runs as the caller so the region RLS of the feed applies to deletions exactly as to rows. Nothing here changes the read path
-- of the feed itself; the Report Center source wires both helpers with step 3.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE bi_tombstones (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dataset     TEXT NOT NULL CHECK (dataset ~ '^[a-z][a-z0-9_.:-]{0,79}$'),
  row_key     TEXT NOT NULL CHECK (length(btrim(row_key)) BETWEEN 1 AND 200),
  is_global   BOOLEAN NOT NULL DEFAULT false,
  region_id   INTEGER CHECK (region_id BETWEEN 1 AND 99),
  deleted_at  TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CHECK (is_global = (region_id IS NULL))
);
CREATE UNIQUE INDEX bi_tombstones_unique ON bi_tombstones (dataset, row_key);
CREATE INDEX bi_tombstones_dataset_idx ON bi_tombstones (dataset, deleted_at);

ALTER TABLE bi_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE bi_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON bi_tombstones FOR SELECT USING (app_is_seeding() OR app_region_read(is_global, region_id));
CREATE POLICY rls_seed_write ON bi_tombstones FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

GRANT SELECT ON bi_tombstones TO pmis_app;
GRANT SELECT, INSERT, UPDATE ON bi_tombstones TO pmis_definer;

-- Record a deletion: one row per (dataset, row_key); a re-delete only freshens deleted_at. Never raises into the caller beyond a bad key:
-- recording a tombstone must not stop the data change it follows.
CREATE OR REPLACE FUNCTION bi_tombstone_record(p_dataset text, p_row_key text, p_region_id integer DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- in-DB proof: a signed-in person or the signed job 'bi_feed' (the feed's own writer); no session and any other job are refused.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') <> 'bi_feed' THEN
    RAISE EXCEPTION 'permission denied: a signed-in session or the signed bi_feed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  IF p_row_key IS NULL OR length(btrim(p_row_key)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'bi feed: not a row key' USING ERRCODE = 'check_violation'; END IF;
  IF p_region_id IS NOT NULL AND p_region_id NOT BETWEEN 1 AND 99 THEN RAISE EXCEPTION 'bi feed: not a region' USING ERRCODE = 'check_violation'; END IF;
  BEGIN
    INSERT INTO public.bi_tombstones (dataset, row_key, is_global, region_id) VALUES (p_dataset, btrim(p_row_key), p_region_id IS NULL, p_region_id)
    ON CONFLICT (dataset, row_key) DO UPDATE SET deleted_at = clock_timestamp(), is_global = EXCLUDED.is_global, region_id = EXCLUDED.region_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END $$;

-- The companion dataset's rows: deletions of one dataset, newest last, optionally since a watermark. SECURITY INVOKER on purpose:
-- the caller's region RLS decides which tombstones it sees, exactly as for the rows of the dataset.
CREATE OR REPLACE FUNCTION bi_tombstones_read(p_dataset text, p_since timestamptz DEFAULT NULL)
RETURNS TABLE (row_key text, deleted_at timestamptz)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  RETURN QUERY SELECT t.row_key, t.deleted_at FROM public.bi_tombstones t
    WHERE t.dataset = p_dataset AND (p_since IS NULL OR t.deleted_at > p_since) ORDER BY t.deleted_at, t.id;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_tombstone_record(text,text,integer)', 'bi_tombstones_read(text,timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION bi_tombstone_record(text, text, integer), bi_tombstones_read(text, timestamptz) TO pmis_app;
  END IF;
END $$;

-- data reset: a log of the feed's deletions (KEEP), patched in place into data_reset_plan() (0361 pattern); pmis_reset_owner gets its grants
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''bi_tombstones''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''bi_tombstones''');
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.bi_tombstones TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_feed_applied', 'workflow', NULL,
        jsonb_build_object('table', 'bi_tombstones', 'write', 'bi_tombstone_record', 'read', 'bi_tombstones_read', 'rls', 'region'),
        'BI tombstone table (migration 1842): deletions with the region RLS of the feed.');

-- Data reset coverage (0152): configuration (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''bi_tombstones''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''bi_tombstones''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.bi_tombstones TO pmis_reset_owner;
