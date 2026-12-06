-- 1161 (FR-15): cycle time of the stages, median and 90th percentile, by region, contractor and site type, across all sites the caller may view.
-- Mirror: db/sql/1161_stage_times_breakdown.sql (kept byte-identical to apps/api/prisma/migrations/1161_stage_times_breakdown/migration.sql).
--   Additive and read only: one function, no table, no setting, no grant or permission change. It reads the same stage rows as stage_times_report (0623):
--   a stage is finished when every counted task that applies is approved; its days run from the first start to the last approval.
--   The group is the region of the site, the contractor (the external party of the stage's latest dated task that has one, else "unassigned") or the
--   site type (sites.site_type, else "unspecified"). Only finished stages count for the median and the P90; open stages are counted separately.
--   Who: view on the sites module, limited to the caller's regions (the same rule as stage_times_report). Nothing is written.

CREATE OR REPLACE FUNCTION public.stage_times_breakdown(p_by text, p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; today date := public.cal_today(); res jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_by IS NULL OR p_by NOT IN ('region', 'contractor', 'type') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/by', 'invalid', 'region, contractor or type.')));
  END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  WITH st AS MATERIALIZED (
    SELECT r.site_id, r.region_id, r.stage_code, r.seq, r.name_en, r.name_ar, r.finished, greatest(coalesce(r.finished, today) - r.started, 0) AS days
      FROM public.stage_times_rows(regs, NULL, p_region) r WHERE r.started IS NOT NULL
  ), g AS MATERIALIZED (
    SELECT st.*,
      CASE p_by
        WHEN 'region' THEN st.region_id::text
        WHEN 'type' THEN coalesce(nullif(btrim(s.site_type), ''), '')
        ELSE coalesce((SELECT t.external_party_id::text
                         FROM public.task_instances t
                         JOIN public.task_definitions td ON td.id = t.task_def_id
                         JOIN public.stage_definitions sd ON sd.id = td.stage_id AND sd.code = st.stage_code AND sd.workflow_id = s.workflow_version_id
                        WHERE t.site_id = st.site_id AND NOT t.is_na AND t.external_party_id IS NOT NULL
                        ORDER BY coalesce(t.approved_date, t.actual_date, t.planned_date) DESC NULLS LAST LIMIT 1), '')
      END AS gkey
      FROM st JOIN public.sites s ON s.id = st.site_id
  ), lab AS (
    SELECT g.gkey,
      CASE p_by WHEN 'region' THEN (SELECT rg.name_en FROM public.regions rg WHERE rg.id = g.gkey::int)
                WHEN 'contractor' THEN (SELECT ep.name FROM public.external_parties ep WHERE ep.id = nullif(g.gkey, '')::uuid)
                ELSE nullif(g.gkey, '') END AS label_en,
      CASE p_by WHEN 'region' THEN (SELECT coalesce(rg.name_ar, rg.name_en) FROM public.regions rg WHERE rg.id = g.gkey::int) END AS label_ar
    FROM (SELECT DISTINCT gkey FROM g) g
  )
  SELECT jsonb_build_object('as_of', today, 'by', p_by, 'region_id', p_region,
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('key', nullif(h.gkey, ''), 'label_en', l.label_en, 'label_ar', l.label_ar, 'code', h.stage_code, 'seq', h.seq,
                'name_en', h.name_en, 'name_ar', h.name_ar, 'finished', h.nfin, 'median_days', h.med, 'p90_days', h.p90, 'open', h.nopen)
                ORDER BY h.p90 DESC NULLS LAST, l.label_en NULLS LAST, h.seq)
              FROM (SELECT gkey, stage_code, min(seq) AS seq, min(name_en) AS name_en, min(name_ar) AS name_ar,
                           (count(*) FILTER (WHERE finished IS NOT NULL))::int AS nfin,
                           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY days) FILTER (WHERE finished IS NOT NULL))::numeric, 1) AS med,
                           round((percentile_cont(0.9) WITHIN GROUP (ORDER BY days) FILTER (WHERE finished IS NOT NULL))::numeric, 1) AS p90,
                           (count(*) FILTER (WHERE finished IS NULL))::int AS nopen
                      FROM g GROUP BY gkey, stage_code) h
              JOIN lab l ON l.gkey = h.gkey), '[]'::jsonb)) INTO res;
  RETURN res;
END $$;

GRANT SELECT ON public.regions, public.external_parties TO pmis_definer;
ALTER FUNCTION public.stage_times_breakdown(text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.stage_times_breakdown(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stage_times_breakdown(text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION public.stage_times_breakdown(text, integer) TO pmis_app; END IF;
END $$;
