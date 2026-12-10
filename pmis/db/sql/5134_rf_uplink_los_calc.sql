-- 5134_rf_uplink_los_calc (D30): Uplink Site and LOS Result are calculated, not typed.
--   Spec 3.11 RF & Design / 3.14 As-Built: Master K "Uplink Site" = the MW Far-end Site of RF & Design (calc, D30); RF & Design AL "LOS Result" = the MW LOS Check of the
--   Selected Acquisition candidate (calc, D30); As-Built AV "MW Uplink Site" = calc from RF & Design. None existed.
-- 1. rf_design_calc(record ids): for an RF & Design or As-Built record answers {uplink_site, los_result}. Computed on read, regions of the caller apply, nothing stored.
--      uplink_site: RF & Design: the MW Far-end Site of the record; As-Built: that of the current approved RF & Design record of the site. Empty and N/A read as none.
--      los_result:  RF & Design only: the MW LOS Check of the Selected (Yes) candidate of the site's Acquisition (current, not voided); none while no candidate is selected.
-- 2. p4a_feed_rf() patched in place (anchored, idempotent, same owner and rights): the approved RF & Design record fills sites.uplink_site (Master L, which Issues
--    and Site 360 read) only while the site column is empty; a typed value and N/A are never overwritten. The change is audited with the other site-identity changes.
-- 3. One-time fill of the sites that have an approved RF & Design far-end and an empty Uplink Site.
-- Mirror: pmis/apps/api/prisma/migrations/5134_rf_uplink_los_calc/migration.sql (kept byte-identical). No table, column, trigger or grant widening.

CREATE OR REPLACE FUNCTION rf_design_calc(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec record; res jsonb := '{}'::jsonb; far text; los text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  FOR rec IN
    SELECT r.id, r.site_id, r.register_key, r.data FROM public.register_records r
    WHERE r.id = ANY (p_ids) AND r.register_key IN ('rf_design', 'as_built') AND public.app_region_read(r.is_global, r.region_id)
  LOOP
    far := NULL; los := NULL;
    IF rec.register_key = 'rf_design' THEN
      far := nullif(btrim(coalesce(rec.data ->> 'mw_far_end_site', '')), '');
    ELSIF rec.site_id IS NOT NULL THEN
      SELECT nullif(btrim(coalesce(x.data ->> 'mw_far_end_site', '')), '') INTO far FROM public.register_records x
       WHERE x.register_key = 'rf_design' AND x.site_id = rec.site_id AND x.is_current AND x.state = 'approved'
       ORDER BY x.approved_at DESC NULLS LAST, x.id LIMIT 1;
    END IF;
    IF upper(coalesce(far, '')) = 'N/A' THEN far := NULL; END IF;
    IF rec.register_key = 'rf_design' AND rec.site_id IS NOT NULL THEN
      SELECT nullif(btrim(coalesce(a.data ->> 'mw_los_check', '')), '') INTO los FROM public.register_records a
       WHERE a.register_key = 'acquisition' AND a.site_id = rec.site_id AND a.is_current AND a.state <> 'voided' AND a.data ->> 'selected' = 'Yes'
       ORDER BY a.created_at DESC, a.id LIMIT 1;
    END IF;
    res := jsonb_set(res, ARRAY[rec.id::text], jsonb_build_object('uplink_site', far, 'los_result', los), true);
  END LOOP;
  RETURN res;
END $$;

DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.p4a_feed_rf(uuid)'::regprocedure);
  IF position('uplink_site' IN def) = 0 THEN
    n := replace(def, 'tower_owner = coalesce(d ->> ''tower_owner'', tower_owner),',
      'uplink_site = CASE WHEN btrim(coalesce(uplink_site, '''')) = '''' AND nullif(btrim(coalesce(d ->> ''mw_far_end_site'', '''')), '''') IS NOT NULL AND upper(btrim(d ->> ''mw_far_end_site'')) <> ''N/A'' THEN btrim(d ->> ''mw_far_end_site'') ELSE uplink_site END, tower_owner = coalesce(d ->> ''tower_owner'', tower_owner),');
    IF n = def THEN RAISE EXCEPTION 'p4a_feed_rf() has no tower_owner assignment to patch'; END IF;
    def := n;
    n := replace(def, '''tower_type'', ''tower_height_m'', ''rf_survey_date''] LOOP', '''tower_type'', ''tower_height_m'', ''rf_survey_date'', ''uplink_site''] LOOP');
    IF n = def THEN RAISE EXCEPTION 'p4a_feed_rf() has no changed-column list to patch'; END IF;
    EXECUTE n;
  END IF;
  EXECUTE 'ALTER FUNCTION public.rf_design_calc(uuid[]) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.rf_design_calc(uuid[]) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.rf_design_calc(uuid[]) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.rf_design_calc(uuid[]) TO pmis_app;
  END IF;
END $$;

-- one-time fill: only an empty Uplink Site, only a real far-end site (never N/A), the latest approved RF & Design record of the site
WITH far AS (
  SELECT DISTINCT ON (r.site_id) r.site_id, btrim(r.data ->> 'mw_far_end_site') AS far_site
    FROM public.register_records r
   WHERE r.register_key = 'rf_design' AND r.is_current AND r.state = 'approved' AND r.site_id IS NOT NULL
     AND nullif(btrim(coalesce(r.data ->> 'mw_far_end_site', '')), '') IS NOT NULL AND upper(btrim(r.data ->> 'mw_far_end_site')) <> 'N/A'
   ORDER BY r.site_id, r.approved_at DESC NULLS LAST, r.id)
UPDATE public.sites s SET uplink_site = far.far_site, updated_at = clock_timestamp()
  FROM far WHERE s.id = far.site_id AND btrim(coalesce(s.uplink_site, '')) = '';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rf_uplink_los_calc_applied', 'workflow', NULL,
        jsonb_build_object('functions', jsonb_build_array('rf_design_calc'), 'patched', 'p4a_feed_rf'),
        'D30: Uplink Site and LOS Result calculated from RF & Design and Acquisition; the Uplink Site of the site filled from the approved far-end while empty (migration 5134).');
