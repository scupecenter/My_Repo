-- BR4 (P-L33): the schedule risk endpoint checks the caller's scope for the site explicitly (sites view in the site's region),
-- not through RLS alone. schedule_risk_site_guard(site) raises insufficient_privilege for an unknown site or one outside the
-- caller's regions (the same answer for both, so existence is not revealed). No table, key or grant change.
CREATE OR REPLACE FUNCTION schedule_risk_site_guard(p_site uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE reg integer; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  regs := public.wf_actor_regions('sites', 'view');
  IF reg IS NULL OR (regs IS NOT NULL AND NOT (reg = ANY (regs))) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION schedule_risk_site_guard(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION schedule_risk_site_guard(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION schedule_risk_site_guard(uuid) TO pmis_definer;
  GRANT SELECT ON public.sites TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION schedule_risk_site_guard(uuid) TO pmis_app;
  END IF;
END $$;
