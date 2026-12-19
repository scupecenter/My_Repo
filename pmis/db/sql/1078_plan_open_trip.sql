-- 1078_plan_open_trip: the Create-plan list gains its third source - a site with an open field trip (owner decision 2026-11-28, the
-- integrated plan/requests proposal item 2). Mirror: db/sql/1078_plan_open_trip.sql
--
--   Additive. A field trip is open while any of its records is unfinished, on the 0824 definitions: a trip-linked booking not returned and
--   not cancelled, a trip-linked advance not settled/closed/cancelled, or a trip-linked Site Requests record still waiting (neither approved
--   nor rejected). The latest version of each record decides (the same DISTINCT ON read as 0824). Such a site now appears in
--   dp_needs_action with the new why reason 'open_trip' even when its work is completed and it has no open problem, and the site leaves the
--   list again when the trip's records finish. A Site Requests record holds the site only while it waits for a decision; an ongoing trip is
--   carried by the vehicle and advance legs.
--   Presentation only: the same entry gate (dp_require_entry), the same region filter, the same cancelled-sites rule; no permission, no
--   visibility and no approval path changes. Restacked on main carrying 1077 (blockers inside dp_needs_action): the function is patched
--   in place by anchor replacement (the 1077 pattern), so blockers and open_trip coexist and neither is lost.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text;
  why_old text := 'CASE WHEN prob.n > 0 THEN ''open_problem'' END], NULL)';
  why_new text := 'CASE WHEN prob.n > 0 THEN ''open_problem'' END, CASE WHEN public.trip_open(s.id) THEN ''open_trip'' END], NULL)';
  where_old text := 'AND (s.overall_status IS DISTINCT FROM ''completed'' OR prob.n > 0))';
  where_new text := 'AND (s.overall_status IS DISTINCT FROM ''completed'' OR prob.n > 0 OR public.trip_open(s.id)))';
BEGIN
  def := pg_get_functiondef('public.dp_needs_action(integer)'::regprocedure);
  IF position('open_trip' IN def) = 0 THEN
    IF position(why_old IN def) = 0 THEN RAISE EXCEPTION '1078: dp_needs_action why anchor is not where it was'; END IF;
    IF position(where_old IN def) = 0 THEN RAISE EXCEPTION '1078: dp_needs_action where anchor is not where it was'; END IF;
    EXECUTE replace(replace(def, why_old, why_new), where_old, where_new);
  END IF;
END $$;

-- The open-trip read itself (0824 latest-version definitions), one door the patched function calls.
CREATE OR REPLACE FUNCTION public.trip_open(p_site uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                  WHERE r.register_key = 'car_dispatcher' AND r.record_type = 'booking' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
                  ORDER BY r.entity_id, r.version_no DESC) b
                  WHERE b.data ->> 'site_id' = p_site::text AND coalesce(b.data ->> 'booking_state', '') NOT IN ('returned', 'cancelled'))
      OR EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                  WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
                  ORDER BY r.entity_id, r.version_no DESC) a
                  WHERE a.site_id = p_site AND coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled'))
      OR EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                  WHERE r.register_key = 'permits_hse' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
                  ORDER BY r.entity_id, r.version_no DESC) q
                  WHERE q.site_id = p_site AND q.state NOT IN ('approved', 'rejected'))
$$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['trip_open(uuid)', 'dp_needs_action(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION dp_needs_action(integer) TO pmis_app';
  END IF;
END $$;
