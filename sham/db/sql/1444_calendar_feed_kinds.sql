-- 1444_calendar_feed_kinds: ENG-8, more kinds of dated lines in the personal calendar feed (0600), each one OFF by default and switched on in Settings > Interface.
-- Mirror: apps/api/prisma/migrations/1444_calendar_feed_kinds/migration.sql (kept byte-identical in db/sql/1444_calendar_feed_kinds.sql).
--
-- Additive. Nothing changes for a person who has not turned their own feed on, and no kind appears until an administrator switches it on.
--   * ui.features gets the section calendar_feed with six switches, all false: dlp_end, tool_calibration, meeting, field_trip, vehicle_due, pm_due.
--     ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (the 1076 pattern); the setting is still written only through
--     admin_set_ui_features (existing guard, reason, If-Match, audit). No new setting routine and no new grant.
--   * calendar_feed_events(text) is patched in place: one UNION ALL branch per kind, each guarded by calendar_feed_kind_on(kind). Same signature, owner and grants.
--   * Own rows only, nothing about anybody else: dlp_end = Warranty / DLP rows the person created (end_date); tool_calibration = Tools & Equipment rows the
--     person holds (custodian, next_due_date); meeting = Meetings where the person is the organiser or an attendee (meeting_date); field_trip = Car Dispatcher
--     bookings where the person is the engineer or the driver (from_date, not cancelled); vehicle_due = Car Dispatcher vehicles whose driver is the person
--     (inspection_date and insurance_expiry); pm_due = preventive-maintenance schedules (pm.schedules, 0261) whose last generated draft the person created
--     (next_due, active only). A schedule never generated has no person and appears in nobody's feed.
--   * Each line carries only the site code, a fixed title and a short code, as before. No link, no attendee list, no record text.
--   * calendar_feed_kind_on(text) is an internal helper (definer only, no grant to the application role).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION calendar_feed_kind_on(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'calendar_feed', p_kind])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"calendar_feed": {"dlp_end": false, "tool_calibration": false, "meeting": false, "field_trip": false, "vehicle_due": false, "pm_due": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''calendar_feed'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'calendar_feed';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/calendar_feed', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('dlp_end', 'tool_calibration', 'meeting', 'field_trip', 'vehicle_due', 'pm_due') THEN errs := errs || public.reg_err_item('/sections/calendar_feed/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/calendar_feed/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"calendar_feed"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/calendar_feed' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- The feed read: one UNION ALL branch per kind, added before the end of the subquery (patched in place, idempotent, an error when the anchor is missing).
DO $$
DECLARE
  def text;
  marker text := E'  ) q;\n  RETURN v_out;';
  add_sql text := $blk$    UNION ALL
    SELECT jsonb_build_object('uid', 'dlp-' || r.id::text, 'kind', 'dlp_end', 'date', r.data->>'end_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Warranty / DLP ends', 'code', coalesce(r.data->>'serial_no', ''))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('dlp_end') AND r.register_key = 'warranty_dlp' AND r.is_current AND r.created_by = v_user AND r.data->>'end_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'tool-' || r.id::text, 'kind', 'tool_calibration', 'date', r.data->>'next_due_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Calibration or inspection due', 'code', coalesce(r.data->>'equipment_no', ''))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('tool_calibration') AND r.register_key = 'tools_equipment' AND r.is_current AND r.data->>'custodian' = v_user::text AND r.data->>'next_due_date' ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'meeting-' || r.id::text, 'kind', 'meeting', 'date', left(r.data->>'meeting_date', 10), 'site_code', coalesce(s.site_code, ''), 'title', left(coalesce(r.data->>'title', 'Meeting'), 80), 'code', '')
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('meeting') AND r.register_key = 'meetings' AND r.is_current AND left(coalesce(r.data->>'meeting_date', ''), 10) ~ '^\d{4}-\d{2}-\d{2}$'
      AND (r.data->>'organiser' = v_user::text OR (jsonb_typeof(r.data->'attendee_users') = 'array' AND r.data->'attendee_users' ? v_user::text))
    UNION ALL
    SELECT jsonb_build_object('uid', 'trip-' || r.id::text, 'kind', 'field_trip', 'date', r.data->>'from_date', 'site_code', coalesce(s.site_code, ''), 'title', 'Field trip', 'code', coalesce(r.data->>'plate_no', ''))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE public.calendar_feed_kind_on('field_trip') AND r.register_key = 'car_dispatcher' AND r.is_current AND r.record_type = 'booking'
      AND coalesce(r.data->>'booking_state', '') NOT IN ('cancelled', 'rejected') AND r.data->>'from_date' ~ '^\d{4}-\d{2}-\d{2}$'
      AND (r.data->>'engineer_user_id' = v_user::text OR r.data->>'driver_user_id' = v_user::text)
    UNION ALL
    SELECT jsonb_build_object('uid', 'veh-' || k.f || '-' || r.id::text, 'kind', 'vehicle_due', 'date', r.data->>k.f, 'site_code', coalesce(s.site_code, ''), 'title', CASE k.f WHEN 'inspection_date' THEN 'Vehicle inspection due' ELSE 'Vehicle insurance expires' END, 'code', coalesce(r.data->>'plate_no', ''))
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id CROSS JOIN (VALUES ('inspection_date'), ('insurance_expiry')) AS k(f)
    WHERE public.calendar_feed_kind_on('vehicle_due') AND r.register_key = 'car_dispatcher' AND r.is_current AND coalesce(r.record_type, '') <> 'booking'
      AND r.data->>'driver_user_id' = v_user::text AND r.data->>k.f ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT jsonb_build_object('uid', 'pm-' || (sc->>'id'), 'kind', 'pm_due', 'date', sc->>'next_due', 'site_code', coalesce(s.site_code, ''), 'title', 'Preventive maintenance due', 'code', left(coalesce(sc->>'name_en', ''), 60))
    FROM public.settings st
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(st.value->'schedules') = 'array' THEN st.value->'schedules' ELSE '[]'::jsonb END) sc
    JOIN public.register_records r ON r.id::text = sc->>'last_record_id' AND r.created_by = v_user
    LEFT JOIN public.sites s ON s.id::text = sc->>'site_id'
    WHERE public.calendar_feed_kind_on('pm_due') AND st.key = 'pm.schedules' AND coalesce((sc->>'active')::boolean, true) AND sc->>'next_due' ~ '^\d{4}-\d{2}-\d{2}$'
$blk$;
BEGIN
  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  IF position('calendar_feed_kind_on' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no subquery end to patch'; END IF;
    EXECUTE replace(def, marker, add_sql || marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)', 'calendar_feed_kind_on(text)', 'calendar_feed_events(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_feed_kinds_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section calendar_feed added to ui.features', 'feed', 'six optional kinds in calendar_feed_events'),
        'ENG-8 (migration 1444): more dated lines in the personal calendar feed, off by default, own rows only. (migration 1444, contract 0.15.1444).');
