-- 1239: the team safety certificates join the dashboard alerts strip (FINAL-D3 follow-up).
--
-- WHAT. dash_strip_team_certs() counts the active contractor teams whose safety certificate has expired or expires within contractor_rules.safety_cert_lead_days,
-- the same dates and lead time the daily contractor alert (contractors_daily_alerts) already uses. Derived and read only: no table, no setting, no data change.
--
-- WHO SEES WHAT. external_teams is readable by pmis_definer only, so the count is one definer function, the way finance_hub_advances is. The caller needs the view right on the
-- Contractors register (wf_actor_regions('contractors', 'view'): none -> null, so no number is shown). A caller limited to some regions counts the teams whose Contractors
-- record sits in those regions; a team with no record counts for an all-regions caller only. Nothing is widened. search_path is fixed, PUBLIC has no execute.
CREATE OR REPLACE FUNCTION dash_strip_team_certs(OUT expired integer, OUT soon integer, OUT lead_days integer, OUT visible boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; today date := public.cal_today();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'dashboard: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('contractors', 'view');
  visible := NOT (regs IS NOT NULL AND cardinality(regs) = 0);
  IF NOT visible THEN expired := 0; soon := 0; lead_days := 0; RETURN; END IF;
  SELECT cr.safety_cert_lead_days INTO lead_days FROM public.contractor_rules cr WHERE cr.id;
  lead_days := coalesce(lead_days, 30);
  SELECT count(*) FILTER (WHERE et.safety_cert_expiry < today)::integer,
         count(*) FILTER (WHERE et.safety_cert_expiry BETWEEN today AND today + lead_days)::integer
    INTO expired, soon
  FROM public.external_teams et
  WHERE et.is_active AND et.safety_cert_expiry IS NOT NULL
    AND (regs IS NULL OR EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = et.source_record_id AND (r.is_global OR r.region_id = ANY(regs))));
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_strip_team_certs() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_strip_team_certs() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_strip_team_certs() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION dash_strip_team_certs() TO pmis_app; END IF;
END $$;
