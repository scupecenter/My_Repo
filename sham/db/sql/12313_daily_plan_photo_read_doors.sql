-- 12313_daily_plan_photo_read_doors: the Daily Plan photo list and upload read daily_plan_rows/daily_plans
-- directly in documents.service, but app_grants.sql revokes every grant on those tables from the app role
-- (0149: the Daily Plan only through its doors), so listing or uploading a Daily Plan photo failed with
-- permission denied (403) for every user. Two read doors close the gap without widening any table grant:
--   * doc_dp_photo_row_ids(plan): the row ids of one plan, for the slot list of that plan.
--   * doc_dp_photo_owner(slot): {plan_id, plan_date, region_id} of a Daily Plan photo slot, or NULL.
-- Both are SECURITY DEFINER (owner pmis_definer, like the 0473 photo doors), refuse a caller with no
-- signed-in actor, and answer only for a plan in a region the caller may see (the same region rule as
-- doc_dp_photo_plan); a plan outside the caller's regions reads as absent, never as an error that leaks it.
-- No table, column or grant changes; app_grants.sql is unchanged. Additive and safe to repeat.
-- Mirror: db/sql/12313_daily_plan_photo_read_doors.sql (kept byte-identical to
-- prisma/migrations/12313_daily_plan_photo_read_doors/migration.sql).

CREATE OR REPLACE FUNCTION doc_dp_photo_row_ids(p_plan uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE seen int[]; pregion integer;
BEGIN
  IF public.app_actor() IS NULL OR p_plan IS NULL THEN RETURN; END IF;
  SELECT region_id INTO pregion FROM public.daily_plans WHERE id = p_plan;
  IF pregion IS NULL THEN RETURN; END IF;
  seen := public.wf_actor_regions('sites', 'view');
  IF seen IS NOT NULL AND (cardinality(seen) = 0 OR NOT (pregion = ANY (seen))) THEN RETURN; END IF;
  RETURN QUERY SELECT id FROM public.daily_plan_rows WHERE plan_id = p_plan;
END $$;

CREATE OR REPLACE FUNCTION doc_dp_photo_owner(p_slot uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE seen int[]; r record;
BEGIN
  IF public.app_actor() IS NULL OR p_slot IS NULL THEN RETURN NULL; END IF;
  SELECT p.id AS plan_id, p.plan_date, p.region_id INTO r
    FROM public.document_slots ds
    JOIN public.daily_plan_rows dr ON dr.id = ds.daily_plan_row_id
    JOIN public.daily_plans p ON p.id = dr.plan_id
   WHERE ds.id = p_slot;
  IF NOT FOUND THEN RETURN NULL; END IF;
  seen := public.wf_actor_regions('sites', 'view');
  IF seen IS NOT NULL AND (cardinality(seen) = 0 OR NOT (r.region_id = ANY (seen))) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('plan_id', r.plan_id, 'plan_date', r.plan_date, 'region_id', r.region_id);
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION doc_dp_photo_row_ids(uuid), doc_dp_photo_owner(uuid) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['doc_dp_photo_row_ids(uuid)', 'doc_dp_photo_owner(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
