-- Fix for migration 1422: acc_refresh_site(site) asked for Quality "create" on acceptance_tests in the site's region, so a reviewer or an approver (view, or
-- view and approve, but no create) got 403 action_forbidden when they moved an acceptance test through approval while the acceptance gate setting was on.
-- The call is made by the save itself, so the person who just saved or decided the test may trigger the recalculation: create, edit or approve in the site's
-- region is enough. Nobody else gains anything: the function still needs a signed-in actor, a site in the actor's view regions and an acceptance test on the
-- site, and it still changes no data of its own. Same signature, owner and grants as 1422 (CREATE OR REPLACE keeps them); no table access changes.
CREATE OR REPLACE FUNCTION acc_refresh_site(p_site uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); si public.sites%ROWTYPE; regs int[]; a "PermissionAction"; ok boolean := false; r int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO si FROM public.sites WHERE id = p_site;
  regs := public.wf_actor_regions(public.reg_module('acceptance_tests'), 'view');
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (si.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  FOREACH a IN ARRAY ARRAY['create', 'edit', 'approve']::"PermissionAction"[] LOOP
    r := public.wf_actor_regions(public.reg_module('acceptance_tests'), a);
    IF r IS NULL OR (cardinality(r) > 0 AND si.region_id = ANY (r)) THEN ok := true; EXIT; END IF;
  END LOOP;
  IF NOT ok THEN PERFORM public.reg_require_grant('acceptance_tests', si.region_id, 'create'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records WHERE register_key = 'acceptance_tests' AND site_id = p_site) THEN RETURN 0; END IF;
  RETURN public.calc_refresh_site(p_site);
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('acc_refresh_site_applied', 'workflow', NULL, jsonb_build_object('function', 'acc_refresh_site(uuid)', 'change', 'create, edit or approve on acceptance_tests is enough'),
        'Fix for 1422: a reviewer or approver of an acceptance test could not trigger the site recalculation of their own decision.');
