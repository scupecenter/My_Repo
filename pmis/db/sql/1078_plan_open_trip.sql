-- 1078_plan_open_trip: the Create-plan list gains its third source - a site with an open field trip (owner decision 2026-11-28, the
-- integrated plan/requests proposal item 2). Mirror: apps/api/prisma/migrations/1078_plan_open_trip/migration.sql
--
--   Additive. A field trip is open while any of its records is unfinished, on the 0824 definitions: a trip-linked booking not returned and
--   not cancelled, a trip-linked advance not settled/closed/cancelled, or a trip-linked Site Requests record still waiting (neither approved
--   nor rejected). The latest version of each record decides (the same DISTINCT ON read as 0824). Such a site now appears in
--   dp_needs_action with the new why reason 'open_trip' even when its work is completed and it has no open problem, and the site leaves the
--   list again when the trip's records finish. A Site Requests record holds the site only while it waits for a decision; an ongoing trip is
--   carried by the vehicle and advance legs.
--   Presentation only: the same entry gate (dp_require_entry), the same region filter, the same cancelled-sites rule; no permission, no
--   visibility and no approval path changes. OVERLAP: #1396 (migration 1077) also re-creates dp_needs_action (it adds `blockers`); whichever
--   lands second must re-create the function with both changes.

SELECT set_config('app.region_ids', '*', true);

-- Anchor: the 0826 shape of dp_needs_action (the open_problem why reason) must be the one on main.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname = 'dp_needs_action'
                   AND pg_get_functiondef(p.oid) LIKE '%open_problem%') THEN
    RAISE EXCEPTION '1078: anchor missing - dp_needs_action is not the 0826 shape';
  END IF;
END $$;

-- dp_needs_action of 0826, re-created with the third source (the open field trip) in the WHERE and in why.
CREATE OR REPLACE FUNCTION dp_needs_action(p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cw boolean; te boolean; enabled boolean; def text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'daily plan: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.dp_require_entry(p_region);
  SELECT bool_or(r.code = 'SITE_ENG_CW'), bool_or(r.code = 'SITE_ENG_TE') INTO cw, te
  FROM public.user_role_assignments ua JOIN public.roles r ON r.id = ua.role_id
  WHERE ua.user_id = actor AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now()) AND r.code IN ('SITE_ENG_CW', 'SITE_ENG_TE');
  enabled := coalesce((public.dp_cfg() -> 'discipline_view' ->> 'enabled')::boolean, true);
  def := CASE WHEN NOT enabled OR public.app_user_is_system_admin(actor) OR coalesce(cw, false) = coalesce(te, false) THEN 'all'
              WHEN cw THEN 'cw' ELSE 'te' END;
  RETURN jsonb_build_object(
    'discipline', jsonb_build_object('enabled', enabled, 'default', def),
    'sites', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'site_id', s.id, 'site_code', s.site_code, 'site_name', s.name, 'overall_status', s.overall_status,
        'why', ARRAY_REMOVE(ARRAY[CASE WHEN s.overall_status IS DISTINCT FROM 'completed' THEN 'open_work' END,
                                  CASE WHEN prob.n > 0 THEN 'open_problem' END,
                                  CASE WHEN trip.open_trip THEN 'open_trip' END], NULL),
        'open_problems', prob.n,
        'cw', (s.scope_tower_erection::text = 'yes' OR s.scope_site_adaption::text = 'yes' OR s.scope_gecol_power::text = 'yes' OR s.scope_hlc_fiber::text = 'yes'),
        'te', (s.scope_te_full::text = 'yes' OR s.scope_te_ip_router_only::text = 'yes')) ORDER BY s.site_code)
      FROM public.sites s
      CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM public.snags g
                          WHERE g.site_id = s.id AND g.status IN ('open', 'fix_uploaded', 'in_review') AND g.cancelled_at IS NULL) prob
      CROSS JOIN LATERAL (SELECT (
        EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                WHERE r.register_key = 'car_dispatcher' AND r.record_type = 'booking' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
                ORDER BY r.entity_id, r.version_no DESC) b
                WHERE b.data ->> 'site_id' = s.id::text AND coalesce(b.data ->> 'booking_state', '') NOT IN ('returned', 'cancelled'))
        OR EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
                ORDER BY r.entity_id, r.version_no DESC) a
                WHERE a.site_id = s.id AND coalesce(a.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled'))
        OR EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (r.entity_id) r.* FROM public.register_records r
                WHERE r.register_key = 'permits_hse' AND r.state <> 'voided' AND r.data ? 'field_trip_ref'
                ORDER BY r.entity_id, r.version_no DESC) q
                WHERE q.site_id = s.id AND q.state NOT IN ('approved', 'rejected'))
      ) AS open_trip) trip
      WHERE s.is_active AND s.region_id = p_region AND s.overall_status <> 'cancelled'
        AND (s.overall_status IS DISTINCT FROM 'completed' OR prob.n > 0 OR trip.open_trip)), '[]'::jsonb));
END $$;
