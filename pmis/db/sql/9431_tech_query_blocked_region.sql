-- BR3 (P-L20): tech_query_task_blocked answers only for a site in the caller's region scope.
-- Out of scope (or unknown site) returns false: the same answer as "not blocked", so nothing about another region leaks.
-- Body as in 9430 plus the region check. No new table, key or grant.
CREATE OR REPLACE FUNCTION tech_query_task_blocked(p_site uuid, p_task_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.tech_queries_policy(); reg integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF NOT FOUND OR NOT public.app_region_check(reg) THEN RETURN false; END IF;
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) OR NOT coalesce((pol ->> 'block_linked_task')::boolean, true) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.register_records r
    WHERE r.register_key = 'tech_queries' AND r.site_id = p_site AND r.state <> 'voided' AND r.is_current
      AND r.data ->> 'task_code' = p_task_code
      AND coalesce(r.data ->> 'status', '') = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))));
END $$;

DO $$
BEGIN
  ALTER FUNCTION tech_query_task_blocked(uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION tech_query_task_blocked(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION tech_query_task_blocked(uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION tech_query_task_blocked(uuid, text) TO pmis_app;
  END IF;
END $$;
