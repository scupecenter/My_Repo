-- 4031 (unification U-25, contract 0.15.4031): one availability and calendar read model, step 1.
--
-- WHY. Dated lines that block or load a person or a vehicle sit in several stores: Car Dispatcher bookings and vehicle dues (register_records), the derived
-- vehicle_reservations (0076), meetings, tool calibration and warranty ends (register_records), and the calendar feed reads some of them again in its own SQL.
-- calendar_events(from, to, site) returns all of them in ONE shape so a conflict check, the capacity view or the feed can read one function.
--
-- WHAT THIS ADDS. A read function only: SECURITY INVOKER, so the caller sees exactly the rows their own row security already shows (region scope, record
-- rights). It reads only tables and columns the application role can already read. No table, no setting key, no permission, no grant on any table and
-- no change to any existing function.
--   calendar_events(p_from date, p_to date, p_site uuid DEFAULT NULL) returns
--     source (the store), kind, ref_id (the id in that store), who_user_id (person when the line has one), vehicle_entity_id (vehicle when it has one),
--     site_id, title (a fixed code, never record text), from_date, to_date (both inclusive).
--   kinds: absence, holiday, vehicle_booking (vehicle_reservations, state reserved), field_trip (Car Dispatcher booking, not cancelled or rejected), vehicle_inspection and
--   vehicle_insurance (Car Dispatcher vehicles), meeting, tool_calibration, dlp_end, daily_plan, sla_due, pm_due.
-- Step 3a (released by the owner, no widening): holiday (the holidays table, reference data) and absence (only through rsn_visible_absences(), the reader of
-- the absences API: own, led people, all for a System Admin). Step 3b (same release): daily plan (the plan rows of the day, region row security), SLA due
-- dates (the due date of every task still open) and PM schedules (the next due date of an active schedule, only for a register the caller may view - the
-- rule of GET /settings/pm-schedules). Capacity stays out: its weekly plan is computed by the API from open tasks and the capacity.plan setting (0666),
-- there are no stored dated rows to read without porting that computation to SQL.
-- Execute is granted to the definer role and the application role, as for the other read functions (alias_norm, entity_alias_resolve).

CREATE OR REPLACE FUNCTION calendar_events(p_from date, p_to date, p_site uuid DEFAULT NULL)
RETURNS TABLE (source text, kind text, ref_id text, who_user_id uuid, vehicle_entity_id uuid, site_id uuid, title text, from_date date, to_date date)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY SELECT x.* FROM (
    -- the vehicle is held for these dates (derived from the booking, the no-overlap store)
    SELECT 'vehicle_reservations'::text AS source, 'vehicle_booking'::text AS kind, vr.id::text AS ref_id,
           CASE WHEN b.data->>'driver_user_id' ~ '^[0-9a-fA-F-]{36}$' THEN (b.data->>'driver_user_id')::uuid END AS who_user_id,
           vr.vehicle_entity_id AS vehicle_entity_id, b.site_id AS site_id, 'Vehicle reserved'::text AS title,
           lower(vr.period) AS from_date, (upper(vr.period) - 1) AS to_date
    FROM public.vehicle_reservations vr JOIN public.register_records b ON b.id = vr.booking_record_id
    WHERE vr.state = 'reserved'
    UNION ALL
    SELECT 'register_records', 'field_trip', r.id::text,
           CASE WHEN r.data->>'engineer_user_id' ~ '^[0-9a-fA-F-]{36}$' THEN (r.data->>'engineer_user_id')::uuid END,
           NULL::uuid, r.site_id, 'Field trip',
           (r.data->>'from_date')::date,
           CASE WHEN r.data->>'to_date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data->>'to_date')::date ELSE (r.data->>'from_date')::date END
    FROM public.register_records r
    WHERE r.register_key = 'car_dispatcher' AND r.is_current AND r.record_type = 'booking'
      AND coalesce(r.data->>'booking_state', '') NOT IN ('cancelled', 'rejected') AND r.data->>'from_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'register_records', k.kind, r.id::text,
           CASE WHEN r.data->>'driver_user_id' ~ '^[0-9a-fA-F-]{36}$' THEN (r.data->>'driver_user_id')::uuid END,
           r.entity_id, r.site_id, k.title, (r.data->>k.f)::date, (r.data->>k.f)::date
    FROM public.register_records r
    CROSS JOIN (VALUES ('inspection_date', 'vehicle_inspection', 'Vehicle inspection due'), ('insurance_expiry', 'vehicle_insurance', 'Vehicle insurance expires')) AS k(f, kind, title)
    WHERE r.register_key = 'car_dispatcher' AND r.is_current AND coalesce(r.record_type, '') <> 'booking' AND r.data->>k.f ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'register_records', 'meeting', r.id::text,
           CASE WHEN r.data->>'organiser' ~ '^[0-9a-fA-F-]{36}$' THEN (r.data->>'organiser')::uuid END,
           NULL::uuid, r.site_id, 'Meeting', left(r.data->>'meeting_date', 10)::date, left(r.data->>'meeting_date', 10)::date
    FROM public.register_records r
    WHERE r.register_key = 'meetings' AND r.is_current AND left(coalesce(r.data->>'meeting_date', ''), 10) ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'register_records', 'tool_calibration', r.id::text,
           CASE WHEN r.data->>'custodian' ~ '^[0-9a-fA-F-]{36}$' THEN (r.data->>'custodian')::uuid END,
           NULL::uuid, r.site_id, 'Calibration or inspection due', (r.data->>'next_due_date')::date, (r.data->>'next_due_date')::date
    FROM public.register_records r
    WHERE r.register_key = 'tools_equipment' AND r.is_current AND r.data->>'next_due_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'register_records', 'dlp_end', r.id::text, NULL::uuid, NULL::uuid, r.site_id, 'Warranty / DLP ends', (r.data->>'end_date')::date, (r.data->>'end_date')::date
    FROM public.register_records r
    WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.data->>'end_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    -- holidays: reference data of the work calendars, readable by the application role (read only there)
    SELECT 'holidays', 'holiday', h.id::text, NULL::uuid, NULL::uuid, NULL::uuid, 'Holiday', h.date, h.date
    FROM public.holidays h
    UNION ALL
    -- daily plan: a site on the plan of the day (rows not removed); the region row security of 0148 applies
    SELECT 'daily_plan', 'daily_plan', r.id::text, NULL::uuid, NULL::uuid, r.site_id, 'On the daily plan', dp.plan_date, dp.plan_date
    FROM public.daily_plan_rows r JOIN public.daily_plans dp ON dp.id = r.plan_id
    WHERE NOT r.removed
    UNION ALL
    -- SLA due dates: the due date of a task still open (the SLA clock of 0016 keeps it); the region row security applies
    SELECT 'task_instances', 'sla_due', ti.id::text, NULL::uuid, NULL::uuid, ti.site_id, 'Task due', ti.due_date, ti.due_date
    FROM public.task_instances ti
    WHERE ti.due_date IS NOT NULL AND ti.state NOT IN ('approved', 'rejected', 'na', 'skipped')
    UNION ALL
    -- PM schedules: the next due date of an active schedule, only for a register the caller may view (the rule of GET /settings/pm-schedules,
    -- 0261); the settings value is reference data the application role reads
    SELECT 'pm_schedules', 'pm_due', s.g ->> 'id', NULL::uuid, NULL::uuid,
           CASE WHEN s.g ->> 'site_id' ~ '^[0-9a-fA-F-]{36}$' THEN (s.g ->> 'site_id')::uuid END,
           'PM schedule due', (s.g ->> 'next_due')::date, (s.g ->> 'next_due')::date
    FROM jsonb_array_elements(public.pm_schedules_json() -> 'schedules') s(g)
    JOIN public.register_definitions d ON d.register_key = s.g ->> 'register_key' AND d.is_active AND d.enabled
    WHERE coalesce((s.g ->> 'active')::boolean, true) AND s.g ->> 'next_due' ~ '^\d{4}-\d{2}-\d{2}$'
      AND (public.app_actor_is_admin('settings', 'edit') OR public.app_can(d.module_key, 'view'))
  ) x
  WHERE x.from_date <= p_to AND x.to_date >= p_from AND (p_site IS NULL OR x.site_id = p_site);
  -- absences: only through rsn_visible_absences() (0140), the reader of the absences API: the caller's own, those of the people they lead, all for a
  -- System Admin. No new rule: this branch cannot show an absence that GET /absences would not. A call without a signed-in actor gets none.
  IF public.app_actor() IS NOT NULL AND p_site IS NULL THEN
    RETURN QUERY SELECT 'absences'::text, 'absence'::text, ab.id::text, ab.user_id, NULL::uuid, NULL::uuid, 'Absence'::text, ab.from_date, ab.to_date
    FROM public.rsn_visible_absences() ab WHERE ab.from_date <= p_to AND ab.to_date >= p_from;
  END IF;
END $$;
COMMENT ON FUNCTION calendar_events(date, date, uuid) IS 'U-25 (4031): one shape for the dated lines of vehicles and people over a period. SECURITY INVOKER: the caller sees only what their own row security shows. Steps 1, 3a and 3b: register_records, vehicle_reservations, holidays, absences (only through rsn_visible_absences()), daily plan, SLA and PM due dates.';

DO $$
BEGIN
  ALTER FUNCTION calendar_events(date, date, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION calendar_events(date, date, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION calendar_events(date, date, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_events(date, date, uuid) TO pmis_app;
  END IF;
END $$;
