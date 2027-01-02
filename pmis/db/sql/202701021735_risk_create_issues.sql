-- 202701021735_risk_create_issues (AUD-RG-RSK-CREATE-ISSUE): "Create issue" on a Materialized risk (stories-registers RG-RSK, BP 09).
-- Rule: when a risk has Status = Materialized, the user presses "Create issue" and one Issue is created for each affected site. The issue names the risk (0322 risk_entity_id), so
-- the risk page lists it (risk_realised_issues). Registers feed each other: nothing is typed twice and nothing new is stored.
--   risk_issue_plan(risk entity id): the plan only (SECURITY DEFINER, but it reads only what the caller may read: the risk by the Risks view right and region, and an existing issue's id only when the caller may read it): the current risk, its affected sites (the picker affected_site_list;
--   else the site codes of affected_site_ids; a risk is not tied to one site) and, per site, the issue that already realises this risk there. Refused when the risk is not
--   visible, is not Materialized (risk_not_materialized) or names no site (no_affected_site). A site that already has an issue for this risk (a draft counts, a voided one does not) is skipped, so a second press
--   never duplicates.
-- The API then creates one Issue draft per site that has none, through the normal register save (reg_save_record as the caller: the Issues create right, the Matrix, the required
-- fields and the approval chain apply). Nothing is written here, no new table, no permission or default change. Additive, idempotent. Mirror: db/sql/202701021735_risk_create_issues.sql.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION risk_issue_plan(p_risk uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; regs int[] := public.wf_actor_regions('risks', 'view'); ids uuid[] := ARRAY[]::uuid[]; c text; sid uuid; sites jsonb := '[]'::jsonb; ex uuid; seen boolean; sc text; v jsonb;
BEGIN
  SELECT * INTO r FROM public.register_records x
   WHERE x.register_key = 'risks' AND x.entity_id = p_risk AND x.is_current AND x.state <> 'voided'
     AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs)) LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This risk is not available.')); END IF;
  IF coalesce(r.data ->> 'status', '') <> 'Materialized' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data/status', 'risk_not_materialized', 'Only a Materialized risk creates issues.')));
  END IF;
  IF jsonb_typeof(r.data -> 'affected_site_list') = 'array' THEN
    FOR v IN SELECT * FROM jsonb_array_elements(r.data -> 'affected_site_list') LOOP
      IF (v #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN ids := ids || (v #>> '{}')::uuid; END IF;
    END LOOP;
  END IF;
  IF coalesce(array_length(ids, 1), 0) = 0 AND btrim(coalesce(r.data ->> 'affected_site_ids', '')) <> '' THEN
    FOREACH c IN ARRAY regexp_split_to_array(btrim(r.data ->> 'affected_site_ids'), '\s*[,;]\s*') LOOP
      CONTINUE WHEN btrim(c) = '' OR upper(btrim(c)) = 'N/A';
      SELECT s.id INTO sid FROM public.sites s WHERE s.site_code = btrim(c);
      IF sid IS NOT NULL AND NOT sid = ANY (ids) THEN ids := ids || sid; END IF;
    END LOOP;
  END IF;
  IF coalesce(array_length(ids, 1), 0) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data/affected_site_list', 'no_affected_site', 'The risk names no affected site.')));
  END IF;
  FOR sid IN SELECT DISTINCT u FROM unnest(ids) u LOOP
    SELECT s.site_code INTO sc FROM public.sites s WHERE s.id = sid;
    CONTINUE WHEN sc IS NULL;
    SELECT i.entity_id, public.app_region_read(i.is_global, i.region_id) INTO ex, seen FROM public.register_records i
     WHERE i.register_key = 'issues' AND i.state <> 'voided' AND i.site_id = sid AND i.data ->> 'risk_entity_id' = p_risk::text LIMIT 1;
    sites := sites || jsonb_build_array(jsonb_build_object('site_id', sid, 'site_code', sc, 'exists', ex IS NOT NULL, 'existing_issue_entity_id', CASE WHEN seen THEN ex END));
  END LOOP;
  RETURN jsonb_build_object('risk', jsonb_build_object('entity_id', p_risk, 'record_id', r.id, 'risk_id', r.data ->> 'risk_id', 'statement', r.data ->> 'risk_statement',
           'mitigation_action', r.data ->> 'mitigation_action', 'action_owner', r.data ->> 'action_owner'), 'sites', sites);
END $$;

GRANT SELECT ON register_records, sites TO sham_definer;

DO $$
BEGIN
  ALTER FUNCTION risk_issue_plan(uuid) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION risk_issue_plan(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN GRANT EXECUTE ON FUNCTION risk_issue_plan(uuid) TO sham_app; END IF;
END $$;
