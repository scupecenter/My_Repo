-- G-2 follow-up (migration 1422): acc_refresh_site(site), the one door the API uses to recalculate a site after an acceptance test is saved,
-- so a task held by an acceptance gate opens at once. Approved by Ahmed (WhatsApp, 2026-12-01 15:13) as a SECURITY DEFINER wrapper with EXECUTE for
-- pmis_app on this function only. calc_refresh_site itself stays granted to pmis_definer only.
-- It checks the signed-in actor, that the site is visible in the actor's Quality regions, that the actor has Quality create or edit in the site's
-- region, and that the site has an acceptance test; then it calls calc_refresh_site. It changes no data of its own.
CREATE OR REPLACE FUNCTION acc_refresh_site(p_site uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); si public.sites%ROWTYPE; regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO si FROM public.sites WHERE id = p_site;
  regs := public.wf_actor_regions(public.reg_module('acceptance_tests'), 'view');
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (si.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  PERFORM public.reg_require_grant('acceptance_tests', si.region_id, 'create');
  IF NOT EXISTS (SELECT 1 FROM public.register_records WHERE register_key = 'acceptance_tests' AND site_id = p_site) THEN RETURN 0; END IF;
  RETURN public.calc_refresh_site(p_site);
END $$;

ALTER FUNCTION acc_refresh_site(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION acc_refresh_site(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acc_refresh_site(uuid) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION acc_refresh_site(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('acc_refresh_site_applied', 'workflow', NULL, jsonb_build_object('function', 'acc_refresh_site(uuid)', 'grant', 'EXECUTE to pmis_app on this function only'),
        'G-2 follow-up (migration 1422): recalculate the site after an acceptance test is saved, when the acceptance gate setting is on.');
