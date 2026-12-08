-- Partners scorecard (spec dashboard-kpis SC-26 and SC-27, gap G-D20): per contractor (CW) or vendor (TE), read from the dashboard's own milestone facts (_dms).
-- A site's partner is the external party of its tasks (task_instances.external_party_id) whose type maps to cw_contractor (stream CW) or te_vendor (stream TE); a site with
-- several parties of one type counts for the one with the most tasks on it, so each site is counted once per stream. Read-only, additive: same scope and filters as the
-- dashboard (the caller's dashboard.view regions). No setting, grant or table.
-- Prime and sub milestone (as the legacy dashboard): CW prime = Site RFI (MS4), sub = CW Completion (MS3); TE prime = On-Air (MS6), sub = TE Completion (MS5).
-- Progress % = prime done / prime applicable. On time % = (on time prime + sub) / (on time + late, prime + sub), on time = done on or before the baseline date.
-- Median full CW (E2E-B) = median working days from the PR date (B1, outsourced) or else the PO / WO date (B2) to the CW PAC date (B13), for CW partners.
-- Median MOS to On-Air (E2E-D1) = median working days from the TE MOS date (D5) to On-Air (MS6), for TE partners.
-- Snags at PAC % = sites with Snags Found = Yes on the CW PAC (B13) or TE PAC (D16) task / max(sites with a PAC date, sites with snags found).
-- Open work = sites whose next milestone has its gate open and is not blocked.
-- Behind baseline = sites with an open milestone whose baseline date has passed. Open issues only for a caller with issues.view (null otherwise).
CREATE OR REPLACE FUNCTION dash_partners(p_ref date, p_region integer, p_cluster text, p_scenario text, p_stream text, p_excl boolean, p_view text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; ref date := coalesce(p_ref, public.cal_today()); live boolean; out_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF ref > public.cal_today() THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/ref_date', 'code', 'in_future', 'message', 'The reference date cannot be in the future.'))));
  END IF;
  live := (ref = public.cal_today());
  SELECT * INTO a FROM public.dash_actor_scope();
  PERFORM public.dash_build_view(p_view);
  PERFORM public.dash_core(ref, a.scope, p_region, p_cluster, p_scenario, p_stream, p_excl, NULL, ARRAY['pipeline'], NULL, 'none', a.issue_scope, a.issues_ok, p_view);
  WITH names AS (
    SELECT DISTINCT ON (sd.code) sd.code, sd.name_en, sd.name_ar
    FROM public.stage_definitions sd JOIN public.workflow_definitions wd ON wd.id = sd.workflow_id
    WHERE sd.is_active ORDER BY sd.code, wd.version DESC
  ), pt AS (
    SELECT ep.id, ep.name, CASE ep.type::text WHEN 'cw_contractor' THEN 'CW' ELSE 'TE' END AS stream
    FROM public.external_parties ep WHERE ep.is_active AND ep.type::text IN ('cw_contractor', 'te_vendor')
  ), vis AS (
    SELECT m.* FROM _dms m JOIN _dsite s ON s.id = m.site_id AND NOT s.cancelled
    WHERE m.state <> 'na' AND m.stream_code IN ('CW', 'TE') AND (p_stream IS NULL OR m.stream_code = p_stream)
      AND (p_view IS NULL OR m.code IN (SELECT code FROM _dviewms))
  ), cnt AS (
    SELECT t.site_id, pt.id AS party_id, pt.name, pt.stream, count(*) AS n
    FROM public.task_instances t JOIN pt ON pt.id = t.external_party_id
    WHERE t.site_id IN (SELECT site_id FROM vis) GROUP BY t.site_id, pt.id, pt.name, pt.stream
  ), own AS (
    SELECT DISTINCT ON (site_id, stream) site_id, party_id, name, stream FROM cnt ORDER BY site_id, stream, n DESC, party_id
  ), pm AS (
    SELECT o.party_id, o.name, o.stream, v.site_id, v.code, v.seq, v.state, v.d, v.base, v.gate_open, v.blocked
    FROM own o JOIN vis v ON v.site_id = o.site_id AND v.stream_code = o.stream
  ), nxt AS (
    SELECT DISTINCT ON (x.party_id, x.site_id) x.party_id, x.site_id, x.gate_open, x.blocked FROM pm x WHERE x.state = 'open' ORDER BY x.party_id, x.site_id, x.seq
  ), iss AS (
    SELECT r.site_id, count(*)::int AS n
    FROM public.register_records r
    WHERE a.issues_ok AND r.register_key = 'issues' AND r.is_current AND r.site_id IN (SELECT site_id FROM own)
      AND (a.issue_scope IS NULL OR EXISTS (SELECT 1 FROM public.sites st WHERE st.id = r.site_id AND st.region_id = ANY (a.issue_scope)))
      AND nullif(r.data ->> 'raised_date', '')::date <= ref
      AND (nullif(r.data ->> 'resolution_date', '')::date IS NULL OR nullif(r.data ->> 'resolution_date', '')::date > ref)
      AND (NOT live OR lower(coalesce(r.data ->> 'issue_status', '')) !~ '^(closed|resolved|done|cancel)')
    GROUP BY r.site_id
  ), per AS (
    SELECT p.party_id, min(p.name) AS name, min(p.stream) AS stream, count(DISTINCT p.site_id)::int AS sites,
      count(*)::int AS applicable, count(*) FILTER (WHERE p.state = 'done')::int AS done,
      count(*) FILTER (WHERE p.code IN ('MS3', 'MS4', 'MS5', 'MS6') AND p.state = 'done' AND p.base IS NOT NULL AND p.d <= p.base)::int AS on_time,
      count(*) FILTER (WHERE p.code IN ('MS3', 'MS4', 'MS5', 'MS6') AND p.state = 'done' AND p.base IS NOT NULL AND p.d > p.base)::int AS late,
      count(DISTINCT p.site_id) FILTER (WHERE p.state = 'open' AND p.base IS NOT NULL AND p.base < ref)::int AS behind_baseline,
      CASE WHEN a.issues_ok THEN coalesce((SELECT sum(i.n) FROM iss i WHERE i.site_id IN (SELECT site_id FROM pm q WHERE q.party_id = p.party_id)), 0)::int END AS open_issues
    FROM pm p GROUP BY p.party_id
  ), prime AS (
    SELECT p.party_id,
      count(DISTINCT p.site_id) FILTER (WHERE p.code = CASE p.stream WHEN 'CW' THEN 'MS4' ELSE 'MS6' END)::int AS prime_app,
      count(DISTINCT p.site_id) FILTER (WHERE p.state = 'done' AND p.code = CASE p.stream WHEN 'CW' THEN 'MS4' ELSE 'MS6' END)::int AS prime_done,
      count(DISTINCT p.site_id) FILTER (WHERE p.code = CASE p.stream WHEN 'CW' THEN 'MS3' ELSE 'MS5' END)::int AS sub_app,
      count(DISTINCT p.site_id) FILTER (WHERE p.state = 'done' AND p.code = CASE p.stream WHEN 'CW' THEN 'MS3' ELSE 'MS5' END)::int AS sub_done
    FROM pm p GROUP BY p.party_id
  ), tk AS (
    SELECT t.site_id, td.code AS tcode, t.actual_date AS ad, t.values ->> 'snags_found' AS snags
    FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
    WHERE td.code IN ('B1', 'B2', 'B13', 'D5', 'D16') AND t.site_id IN (SELECT site_id FROM own) AND NOT coalesce(t.is_na, false)
  ), st AS (
    SELECT o.party_id, o.site_id, o.stream,
      coalesce((SELECT k.ad FROM tk k WHERE k.site_id = o.site_id AND k.tcode = 'B1' AND k.ad IS NOT NULL LIMIT 1), (SELECT k.ad FROM tk k WHERE k.site_id = o.site_id AND k.tcode = 'B2' AND k.ad IS NOT NULL LIMIT 1)) AS cw_start,
      (SELECT k.ad FROM tk k WHERE k.site_id = o.site_id AND k.tcode = 'B13' AND k.ad IS NOT NULL AND k.ad <= ref LIMIT 1) AS cw_pac,
      (SELECT k.ad FROM tk k WHERE k.site_id = o.site_id AND k.tcode = 'D5' AND k.ad IS NOT NULL LIMIT 1) AS te_mos,
      (SELECT m.d FROM pm m WHERE m.party_id = o.party_id AND m.site_id = o.site_id AND m.code = 'MS6' AND m.state = 'done') AS on_air,
      (SELECT k.ad FROM tk k WHERE k.site_id = o.site_id AND k.tcode = CASE o.stream WHEN 'CW' THEN 'B13' ELSE 'D16' END AND k.ad IS NOT NULL AND k.ad <= ref LIMIT 1) AS pac,
      EXISTS (SELECT 1 FROM tk k WHERE k.site_id = o.site_id AND k.tcode = CASE o.stream WHEN 'CW' THEN 'B13' ELSE 'D16' END AND k.snags = 'Yes') AS snag
    FROM (SELECT DISTINCT party_id, site_id, stream FROM pm) o
  ), med AS (
    SELECT s.party_id,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY (SELECT ce.wd FROM _dcal ce WHERE ce.d = s.cw_pac) - (SELECT cs.wd FROM _dcal cs WHERE cs.d = s.cw_start))
        FILTER (WHERE s.stream = 'CW' AND s.cw_start IS NOT NULL AND s.cw_pac IS NOT NULL AND s.cw_pac >= s.cw_start) AS med_cw,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY (SELECT ce.wd FROM _dcal ce WHERE ce.d = s.on_air) - (SELECT cs.wd FROM _dcal cs WHERE cs.d = s.te_mos))
        FILTER (WHERE s.stream = 'TE' AND s.te_mos IS NOT NULL AND s.on_air IS NOT NULL AND s.on_air >= s.te_mos) AS med_mos,
      count(*) FILTER (WHERE s.snag)::int AS snag_sites, count(*) FILTER (WHERE s.pac IS NOT NULL)::int AS pac_sites
    FROM st s GROUP BY s.party_id
  ), work AS (
    SELECT party_id, count(*) FILTER (WHERE gate_open AND NOT blocked)::int AS open_work FROM nxt GROUP BY party_id
  ), mbar AS (
    SELECT p.party_id, p.code, min(p.seq) AS seq, count(*)::int AS applicable, count(*) FILTER (WHERE p.state = 'done')::int AS done,
           count(*) FILTER (WHERE p.base IS NOT NULL AND p.base <= ref)::int AS planned
    FROM pm p GROUP BY p.party_id, p.code
  )
  SELECT jsonb_build_object('ref_date', ref, 'items', coalesce(jsonb_agg(jsonb_build_object(
      'party_id', x.party_id, 'name', x.name, 'stream', x.stream, 'sites', x.sites, 'prime_done', pr.prime_done, 'prime_applicable', pr.prime_app,
      'sub_done', pr.sub_done, 'sub_applicable', pr.sub_app, 'done', x.done, 'applicable', x.applicable,
      'progress_pct', CASE WHEN pr.prime_app > 0 THEN round(100.0 * pr.prime_done / pr.prime_app, 1) END,
      'median_cw_wd', CASE WHEN x.stream = 'CW' THEN round(md.med_cw::numeric, 1) END, 'median_mos_onair_wd', CASE WHEN x.stream = 'TE' THEN round(md.med_mos::numeric, 1) END,
      'snags_pct', CASE WHEN greatest(md.pac_sites, md.snag_sites) > 0 THEN round(100.0 * md.snag_sites / greatest(md.pac_sites, md.snag_sites), 1) END,
      'on_time_pct', CASE WHEN x.on_time + x.late > 0 THEN round(100.0 * x.on_time / (x.on_time + x.late), 1) END,
      'open_work', coalesce(w.open_work, 0), 'behind_baseline', x.behind_baseline, 'open_issues', x.open_issues,
      'milestones', (SELECT jsonb_agg(jsonb_build_object('code', b.code, 'name', n.name_en, 'name_ar', n.name_ar, 'done', b.done, 'applicable', b.applicable, 'planned', b.planned) ORDER BY b.seq)
                     FROM mbar b LEFT JOIN names n ON n.code = b.code WHERE b.party_id = x.party_id)
    ) ORDER BY x.sites DESC, x.name), '[]'::jsonb))
  INTO out_ FROM per x JOIN prime pr ON pr.party_id = x.party_id LEFT JOIN med md ON md.party_id = x.party_id LEFT JOIN work w ON w.party_id = x.party_id;
  RETURN out_;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_partners(date, integer, text, text, text, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_partners(date, integer, text, text, text, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_partners(date, integer, text, text, text, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_partners(date, integer, text, text, text, boolean, text) TO pmis_app;
  END IF;
END $$;
