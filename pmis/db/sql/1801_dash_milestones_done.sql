-- 1801 (DB-P10b step 2b): the milestones done per site on a reference date, read with the same rule as the dashboard.
-- dash_milestones_done(p_ref) builds the facts of dash_core exactly as dash_drill_sites does (the caller's dashboard.view regions,
-- the snapshot of a past date when there is one, the dated facts otherwise) and returns every (site, milestone code) that is done and
-- not cancelled on that date: the rows `milestones[].completed` counts. No filter, no write, no change to dash_core or dash_drill_sites.
-- The map compares today with an earlier date to mark the sites that reached a milestone in between.
CREATE OR REPLACE FUNCTION dash_milestones_done(p_ref date)
RETURNS TABLE (site_id uuid, code text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; today date := public.cal_today(); ref date := coalesce(p_ref, today); snap date;
BEGIN
  SELECT * INTO a FROM public.dash_actor_scope();
  IF ref > today THEN PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/ref_date', 'code', 'in_future', 'message', 'The reference date cannot be in the future.')))); END IF;
  IF ref < today AND EXISTS (SELECT 1 FROM public.site_snapshots WHERE snapshot_date = ref) THEN snap := ref; END IF;
  PERFORM public.dash_build_cal();
  IF snap IS NOT NULL THEN PERFORM public.dash_build_facts_snap(snap, a.scope, NULL, NULL, NULL);
  ELSE PERFORM public.dash_build_facts(ref, a.scope, NULL, NULL, NULL); END IF;
  RETURN QUERY SELECT DISTINCT m.site_id, m.code::text FROM _dms m JOIN _dsite s ON s.id = m.site_id WHERE NOT s.cancelled AND m.state = 'done';
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_milestones_done(date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_milestones_done(date) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_milestones_done(date) TO pmis_app;
  END IF;
END $$;
