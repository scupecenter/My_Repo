-- 9506_definer_doors_e (tighten only): the door rule on issues_weekly_trend and wh_stock_summary (module view, and the caller-supplied region list is cut to the actor's regions), job_enabled (JobsService now asks inside a signed job context), qc_geofence_calc (snags view), site_master_party_name and site_master_team_name (sites view); intake_quota_wait stays public by design, with a grant-gate reason comment.
-- Same signatures, owners and results; the three bodies that were LANGUAGE sql move to plpgsql so they can raise. Door: a signed-in person, the signed job or a migration (module view where the caller is a screen).
-- EXECUTE is explicit in app_grants.sql (REVOKE FROM PUBLIC, GRANT to sham_app).
-- Mirror: db/sql/9506_definer_doors_e.sql (byte-identical to prisma/migrations/9506_definer_doors_e/migration.sql).

CREATE OR REPLACE FUNCTION issues_weekly_trend(p_scope integer[], p_weeks integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE regs int[]; n integer := least(greatest(coalesce(p_weeks, 12), 4), 52); today date := public.cal_today(); first_w date; out_ jsonb;
BEGIN
  -- door rule (9506, tighten only): the signed job, a migration, or a signed-in person with issues view in at least one region, and the caller-supplied region list is cut down to the regions that person may see.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('issues', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'issues_weekly_trend: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF regs IS NOT NULL THEN p_scope := CASE WHEN p_scope IS NULL THEN regs ELSE ARRAY(SELECT unnest(p_scope) INTERSECT SELECT unnest(regs)) END; END IF;
  END IF;
  first_w := date_trunc('week', today::timestamp)::date - 7 * (n - 1);
  WITH w AS (
    SELECT g::date AS ws, least(g::date + 6, today) AS we FROM generate_series(first_w::timestamp, date_trunc('week', today::timestamp), interval '7 days') g
  ), i AS (
    SELECT nullif(r.data ->> 'raised_date', '')::date AS raised, nullif(r.data ->> 'resolution_date', '')::date AS resolved
    FROM public.register_records r JOIN public.sites s ON s.id = r.site_id AND s.overall_status::text <> 'cancelled'
    WHERE r.register_key = 'issues' AND r.is_current AND (p_scope IS NULL OR s.region_id = ANY (p_scope))
  )
  SELECT jsonb_build_object('weeks', n, 'as_of', today, 'items', coalesce(jsonb_agg(jsonb_build_object(
      'week_start', w.ws, 'week_end', w.we,
      'opened', (SELECT count(*) FROM i WHERE i.raised BETWEEN w.ws AND w.we),
      'closed', (SELECT count(*) FROM i WHERE i.resolved BETWEEN w.ws AND w.we),
      'open_end', (SELECT count(*) FROM i WHERE i.raised <= w.we AND (i.resolved IS NULL OR i.resolved > w.we))) ORDER BY w.ws), '[]'::jsonb))
  INTO out_ FROM w;
  RETURN out_;
END 
$$;

CREATE OR REPLACE FUNCTION wh_stock_summary(p_from date, p_to date, p_regions integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE regs int[]; out_ jsonb; d_to date := coalesce(p_to, public.cal_today()); d_from date := coalesce(p_from, public.cal_today() - 29);
BEGIN
  -- door rule (9506, tighten only): the signed job, a migration, or a signed-in person with warehouse view in at least one region, and the caller-supplied region list is cut down to the regions that person may see.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('warehouse', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'wh_stock_summary: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF regs IS NOT NULL THEN p_regions := CASE WHEN p_regions IS NULL THEN regs ELSE ARRAY(SELECT unnest(p_regions) INTERSECT SELECT unnest(regs)) END; END IF;
  END IF;
  IF d_from > d_to THEN
    PERFORM public.sv_fail('validation_failed', 'The period starts after it ends.', '{"errors":[{"path":"/from","code":"invalid_range"}]}');
  END IF;
  WITH fl AS (
    SELECT i.item_group AS grp, m.kind, m.region_id, li.qty
    FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id AND m.status = 'posted'
    JOIN public.warehouse_items i ON i.id = li.item_id
    WHERE m.kind IN ('receipt', 'issue', 'return') AND (m.posted_at AT TIME ZONE 'Africa/Tripoli')::date BETWEEN d_from AND d_to
      AND (m.kind = 'receipt' OR p_regions IS NULL OR m.region_id = ANY (p_regions))
  ), sl AS (
    SELECT i.item_group AS grp, count(*) AS items, count(DISTINCT i.unit) FILTER (WHERE i.unit IS NOT NULL) AS units,
           sum(s.on_hand) AS on_hand, sum(s.reserved) AS reserved, sum(s.available) AS available
    FROM public.warehouse_items i JOIN public.wh_stock_levels(NULL, NULL) s ON s.item_id = i.id GROUP BY i.item_group
  ), g AS (
    SELECT sl.grp, sl.items, sl.units, sl.on_hand, sl.reserved, sl.available,
      coalesce((SELECT sum(qty) FROM fl WHERE fl.grp = sl.grp AND fl.kind = 'receipt'), 0) AS received,
      coalesce((SELECT sum(qty) FROM fl WHERE fl.grp = sl.grp AND fl.kind = 'issue'), 0) AS issued,
      coalesce((SELECT sum(qty) FROM fl WHERE fl.grp = sl.grp AND fl.kind = 'return'), 0) AS returned
    FROM sl
  ), r AS (
    SELECT fl.grp, fl.region_id, sum(fl.qty) FILTER (WHERE fl.kind = 'issue') AS issued, sum(fl.qty) FILTER (WHERE fl.kind = 'return') AS returned
    FROM fl WHERE fl.kind IN ('issue', 'return') AND fl.region_id IS NOT NULL GROUP BY fl.grp, fl.region_id
  )
  SELECT jsonb_build_object('from', d_from, 'to', d_to,
    'totals', jsonb_build_object('received', coalesce(sum(g.received), 0)::float8, 'issued', coalesce(sum(g.issued), 0)::float8, 'returned', coalesce(sum(g.returned), 0)::float8,
      'on_hand', coalesce(sum(g.on_hand), 0)::float8, 'reserved', coalesce(sum(g.reserved), 0)::float8, 'available', coalesce(sum(g.available), 0)::float8),
    'groups', coalesce(jsonb_agg(jsonb_build_object('group', g.grp, 'items', g.items, 'mixed_units', g.units > 1,
      'received', g.received::float8, 'issued', g.issued::float8, 'returned', g.returned::float8,
      'on_hand', g.on_hand::float8, 'reserved', g.reserved::float8, 'available', g.available::float8,
      'by_region', coalesce((SELECT jsonb_agg(jsonb_build_object('region_id', r.region_id, 'issued', coalesce(r.issued, 0)::float8, 'returned', coalesce(r.returned, 0)::float8)
                                ORDER BY r.region_id) FROM r WHERE r.grp = g.grp), '[]'::jsonb)) ORDER BY g.grp), '[]'::jsonb))
  INTO out_ FROM g;
  RETURN out_;
END 
$$;

CREATE OR REPLACE FUNCTION job_enabled(p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9506, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'job_enabled: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce((SELECT j.is_active FROM public.job_registry j WHERE j.code = p_code), true)
  );
END
$$;

CREATE OR REPLACE FUNCTION qc_geofence_calc(p_snag uuid, p_lat numeric, p_lon numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE regs int[]; r integer := public.qc_geofence_radius(); slat numeric; slon numeric; d numeric;
BEGIN
  -- door rule (9506, tighten only): the signed job, a migration, or a signed-in person with snags view in at least one region.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('snags', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'qc_geofence_calc: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  SELECT st.latitude, st.longitude INTO slat, slon FROM public.snags sg JOIN public.sites st ON st.id = sg.site_id WHERE sg.id = p_snag;
  IF p_lat IS NULL OR p_lon IS NULL OR slat IS NULL OR slon IS NULL THEN
    RETURN jsonb_build_object('distance', NULL, 'result', 'no_gps', 'radius', r);
  END IF;
  d := 2 * 6371000 * asin(least(1, sqrt(power(sin(radians(slat - p_lat) / 2), 2) + cos(radians(p_lat)) * cos(radians(slat)) * power(sin(radians(slon - p_lon) / 2), 2))));
  RETURN jsonb_build_object('distance', round(d, 1), 'result', CASE WHEN d > r THEN 'outside' ELSE 'inside' END, 'radius', r);
END 
$$;

CREATE OR REPLACE FUNCTION site_master_party_name(p_party uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9506, tighten only): the signed job, a migration, or a signed-in person with sites view in at least one region.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('sites', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'site_master_party_name: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN (
SELECT ep.name FROM public.external_parties ep WHERE ep.id = p_party
  );
END
$$;

CREATE OR REPLACE FUNCTION site_master_team_name(p_team uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9506, tighten only): the signed job, a migration, or a signed-in person with sites view in at least one region.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) AND NOT public.app_is_seeding() THEN
    regs := public.wf_actor_regions('sites', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'site_master_team_name: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN (
SELECT et.name FROM public.external_teams et WHERE et.id = p_team
  );
END
$$;

CREATE OR REPLACE FUNCTION intake_quota_wait(p_form uuid, p_sender text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE f public.intake_forms%ROWTYPE; n int; oldest timestamptz;
BEGIN
  -- grant-gate (9506): intentionally public. The anonymous public intake flow (IntakeService, no signed-in person and no job context) asks this before accepting a submission; it only counts submissions per form and sender hash and returns a wait in seconds, so there is no caller to check. Do not add a door here.
  SELECT * INTO f FROM public.intake_forms WHERE id = p_form;
  IF f.id IS NULL THEN RETURN 0; END IF;
  SELECT count(*), min(created_at) INTO n, oldest FROM public.intake_submissions WHERE form_id = p_form AND created_at > now() - interval '1 hour';
  IF n >= f.max_per_hour THEN RETURN greatest(1, ceil(extract(epoch FROM (oldest + interval '1 hour' - now())))::int); END IF;
  SELECT count(*), min(created_at) INTO n, oldest FROM public.intake_submissions WHERE form_id = p_form AND sender_hash = p_sender AND created_at > now() - interval '1 hour';
  IF n >= greatest(3, f.max_per_hour / 5) THEN RETURN greatest(1, ceil(extract(epoch FROM (oldest + interval '1 hour' - now())))::int); END IF;
  RETURN 0;
END 
$$;
