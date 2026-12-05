-- 1440_baseline_variance_complete (R2-2, contract 0.15.1440): the dashboard card "Baseline variance by region and contractor".
-- Mirror: db/sql/1440_baseline_variance_complete.sql (kept identical).
--
-- Dashboard catalogue only; no new table or permission/grant change.
--   The card code ops_baseline_variance in the dashboard settings catalogue (migration 0108), so it is shown, hidden and ordered per tab in
--   Settings > Dashboard like every other card. The card reads GET /dashboard/baseline-variance, which only reads existing data
--   (approved baseline entries and approved milestone tasks). No permission, grant or threshold changes.

SELECT set_config('app.region_ids', '*', true);

-- Patches the stored function text (as 0810 does), never replaces the whole function. Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_baseline_variance"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_baseline_variance","label_en":"Baseline variance: plan vs actual by milestone","label_ar":"تباين خط الأساس: المخطط مقابل الفعلي حسب المعلم"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;


-- Capture metadata lives on the version; site dates remain in the region-scoped table.
ALTER TABLE public.baseline_versions ADD COLUMN variance_captured_at timestamptz;
ALTER TABLE public.baseline_versions ADD COLUMN variance_capture_source text;
UPDATE public.baseline_versions SET variance_captured_at=clock_timestamp(), variance_capture_source='legacy_capture'
WHERE status IN ('approved','superseded');

-- Immutable snapshot rows follow the existing baseline entries region boundary.
-- Snapshot reset is classified with sites and deleted before the baseline version.
CREATE TABLE public.baseline_variance_snapshots (
  version_id uuid NOT NULL REFERENCES public.baseline_versions(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  region_id integer NOT NULL,
  milestone_code text NOT NULL,
  baseline_date date NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source text NOT NULL CHECK (source IN ('approval', 'legacy_capture')),
  PRIMARY KEY (version_id, site_id, milestone_code)
);
CREATE INDEX baseline_variance_snapshots_region_idx ON public.baseline_variance_snapshots(region_id, version_id);
ALTER TABLE public.baseline_variance_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.baseline_variance_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY baseline_variance_snapshot_region ON public.baseline_variance_snapshots
  USING (public.app_region_check(region_id)) WITH CHECK (public.app_region_check(region_id));
REVOKE ALL ON public.baseline_variance_snapshots FROM PUBLIC;
GRANT SELECT, INSERT ON public.baseline_variance_snapshots TO pmis_app;
GRANT SELECT, DELETE ON public.baseline_variance_snapshots TO pmis_reset_owner;
-- F-3 (migration 4126, PR #2958): an approval through baseline_version_approve runs as pmis_definer and the capture trigger below is
-- INVOKER, so the snapshot rows are inserted by pmis_definer. The same guarded grant as 4126, so either merge order works. The row policy
-- baseline_variance_snapshot_region passes for pmis_definer (BYPASSRLS, db/sql/002_region_rls.sql).
DO $$
BEGIN
  IF to_regclass('public.baseline_variance_snapshots') IS NOT NULL THEN
    GRANT SELECT, INSERT ON public.baseline_variance_snapshots TO pmis_definer;
  END IF;
END $$;

-- Existing dates have no recoverable approval history. Never call this an approval capture.
INSERT INTO public.baseline_variance_snapshots(version_id,site_id,region_id,milestone_code,baseline_date,source)
SELECT be.version_id,be.site_id,be.region_id,be.milestone_code,be.baseline_date,'legacy_capture'
FROM public.baseline_entries be JOIN public.baseline_versions bv ON bv.id=be.version_id
WHERE bv.status IN ('approved','superseded') AND be.baseline_date IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.baseline_variance_mark() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.variance_captured_at IS NOT NULL THEN
    NEW.variance_captured_at := OLD.variance_captured_at;
    NEW.variance_capture_source := OLD.variance_capture_source;
  ELSIF NEW.status = 'approved' THEN
    NEW.variance_captured_at := clock_timestamp();
    NEW.variance_capture_source := 'approval';
  ELSE
    NEW.variance_captured_at := NULL;
    NEW.variance_capture_source := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER baseline_variance_mark BEFORE INSERT OR UPDATE ON public.baseline_versions
FOR EACH ROW EXECUTE FUNCTION public.baseline_variance_mark();

CREATE OR REPLACE FUNCTION public.baseline_variance_capture() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.variance_capture_source = 'approval' AND NEW.status = 'approved'
    AND (TG_OP = 'INSERT' OR OLD.variance_captured_at IS NULL) THEN
    INSERT INTO public.baseline_variance_snapshots(version_id,site_id,region_id,milestone_code,baseline_date,captured_at,source)
    SELECT NEW.id,be.site_id,be.region_id,be.milestone_code,be.baseline_date,NEW.variance_captured_at,'approval'
      FROM public.baseline_entries be WHERE be.version_id=NEW.id AND be.baseline_date IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER baseline_variance_capture AFTER INSERT OR UPDATE ON public.baseline_versions
FOR EACH ROW EXECUTE FUNCTION public.baseline_variance_capture();


-- Invoker trigger: never escalates the caller's rights or bypasses region RLS.
REVOKE ALL ON FUNCTION public.baseline_variance_capture() FROM PUBLIC;

-- Inserts occur only from the version approval trigger. An application table grant
-- is not a second write API; existing dates cannot be replaced or extended later.
CREATE OR REPLACE FUNCTION public.baseline_variance_snapshot_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND pg_trigger_depth() >= 2 THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Baseline variance snapshots are immutable' USING ERRCODE='insufficient_privilege';
END $$;
CREATE TRIGGER baseline_variance_snapshot_guard BEFORE INSERT OR UPDATE OR DELETE ON public.baseline_variance_snapshots
FOR EACH ROW EXECUTE FUNCTION public.baseline_variance_snapshot_guard();

-- Snapshot rows are site data and are deleted before baseline versions.
DO $$
DECLARE def text;
  anchor text := $anchor$('baseline_entries', 'delete', 'sites', 'ARRAY[''sites'']')$anchor$;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('baseline_variance_snapshots' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan baseline entry anchor missing'; END IF;
    EXECUTE replace(def, anchor, $row$('baseline_variance_snapshots', 'delete', 'sites', 'ARRAY[''sites'']'), $row$ || anchor);
  END IF;
END $$;
DO $$
DECLARE f record; def text; matched boolean := false; anchor text := $anchor$'baseline_entries', 'baseline_versions',$anchor$;
BEGIN
  FOR f IN SELECT oid FROM pg_proc WHERE proname='data_reset_core' AND pronamespace='public'::regnamespace LOOP
    def := pg_get_functiondef(f.oid);
    IF position('baseline_variance_snapshots' IN def) > 0 THEN matched := true;
    ELSIF position(anchor IN def) > 0 THEN
      EXECUTE replace(def, anchor, $row$'baseline_variance_snapshots', $row$ || anchor);
      matched := true;
    END IF;
  END LOOP;
  IF NOT matched THEN RAISE EXCEPTION 'data_reset_core baseline delete-order anchor missing'; END IF;
END $$;
