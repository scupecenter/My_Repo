-- 12707_daily_plan_related_read_door: the related/impact reader (entity-related.service) surfaces the
-- Daily Plans containing a site beside the register rows of that site, but it read daily_plans and
-- daily_plan_rows directly, and app_grants.sql revokes every grant on those tables from the app role
-- (0149: the Daily Plan only through its doors), so the site/task related panel and the entity page
-- failed with permission denied (403) for every user, admins included. One read door closes the gap
-- without widening any table grant, exactly as 12313 did for the Daily Plan photo reads:
--   * daily_plan_related_plans(site): the plans containing the site, in the related reader's row shape.
-- It is SECURITY DEFINER (owner pmis_definer, like the 12313 doors), refuses a caller with no
-- signed-in actor, and answers only for a plan in a region the caller may see under the daily_plan
-- module (the register_definitions module of the daily_plan group, so the reader's own module/region
-- filtering and this door agree); a plan outside the caller's regions reads as absent, never as an
-- error that leaks it. No table, column or grant changes; app_grants.sql is unchanged. Additive and
-- safe to repeat.
-- Mirror: db/sql/12707_daily_plan_related_read_door.sql (kept byte-identical to
-- prisma/migrations/12707_daily_plan_related_read_door/migration.sql).

CREATE OR REPLACE FUNCTION daily_plan_related_plans(p_site uuid)
RETURNS TABLE (grp text, register_key text, region_id integer, is_global boolean, site_id text, id text, title text, state text, href text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'daily_plan'::text, 'daily_plan'::text, p.region_id, false, r.site_id::text, p.id::text,
         'Daily Plan ' || p.plan_date::text,
         CASE WHEN p.locked_at IS NULL THEN 'open' ELSE 'locked' END,
         '/my-work/daily-plan?date=' || p.plan_date::text
    FROM public.daily_plans p
    JOIN public.daily_plan_rows r ON r.plan_id = p.id AND NOT r.removed
    CROSS JOIN LATERAL (SELECT public.wf_actor_regions('daily_plan', 'view') AS seen) s
   WHERE r.site_id = p_site
     AND public.app_actor() IS NOT NULL
     AND (s.seen IS NULL OR p.region_id = ANY (s.seen))
   ORDER BY p.plan_date DESC, p.id
$$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION daily_plan_related_plans(uuid) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['daily_plan_related_plans(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
