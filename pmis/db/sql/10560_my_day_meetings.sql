-- 10560_my_day_meetings (C5-13): the seventh "My day" box — today's meetings/appointments.
-- Source (verified in build, migration 1444): the meetings register (register_key 'meetings', register_definitions
-- enabled, site_scoped false) — meeting_date + title, organiser or attendee_users. No new source is built.
-- ui.features gains two keys in the my_day section (patched in place, idempotently):
--   meetings_box (boolean, default true) — show the seventh box; meetings_limit (integer 1-24, default 8).
-- my_day_meetings_json(user) answers the box: the meetings of today in the caller's timezone (their do-not-disturb
-- timezone when set, else the notification policy timezone, else Africa/Tripoli), up to the limit, with the total
-- and the remainder; a meeting carrying a time is flagged while it is happening (start .. start + 1 hour).
-- Each item links to its register record (/registers/meetings/records/<id>). A caller with no meetings today gets
-- an empty list, never an error. Mirror: db/sql/10560_my_day_meetings.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $outer$
DECLARE
  def text;
  seed_marker text := '"my_day": {"enabled": true, "change_days": 3}';
  seed_add text := '"my_day": {"enabled": true, "change_days": 3, "meetings_box": true, "meetings_limit": 8}';
  key_marker text := 'IF kk NOT IN (''enabled'', ''change_days'') THEN';
  key_add text := 'IF kk NOT IN (''enabled'', ''change_days'', ''meetings_box'', ''meetings_limit'') THEN';
  val_marker text := 'errs := errs || public.reg_err_item(''/sections/my_day/change_days'', ''out_of_range'', ''From 1 to 30 days.'');';
  val_add text := $blk$
      IF s -> 'meetings_box' IS NOT NULL AND jsonb_typeof(s -> 'meetings_box') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/my_day/meetings_box', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'meetings_limit' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'meetings_limit') IS DISTINCT FROM 'number' OR (s ->> 'meetings_limit') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/my_day/meetings_limit', 'invalid', 'A whole number from 1 to 24.');
        ELSIF (s ->> 'meetings_limit')::integer < 1 OR (s ->> 'meetings_limit')::integer > 24 THEN
          errs := errs || public.reg_err_item('/sections/my_day/meetings_limit', 'out_of_range', 'From 1 to 24.');
        END IF;
      END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('meetings_box' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no my_day section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('meetings_box' IN def) = 0 THEN
    IF position(key_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day key list to patch'; END IF;
    IF position(val_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no my_day change_days check to patch'; END IF;
    EXECUTE replace(replace(def, key_marker, key_add), val_marker, val_marker || val_add);
  END IF;
END $outer$;

-- The box read: today's meetings of the caller from the meetings register (the same source and the same
-- organiser/attendee rule the calendar feed uses in migration 1444). Date-only meetings carry no time and are
-- never flagged as happening now; a meeting with a time is flagged for one hour from its start.
CREATE OR REPLACE FUNCTION my_day_meetings_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  feat jsonb;
  lim integer := 8;
  tz text;
  today date;
  avail boolean;
  items jsonb;
  total integer;
BEGIN
  SELECT coalesce((SELECT s.value -> 'sections' -> 'my_day' FROM public.settings s WHERE s.key = 'ui.features'), '{}'::jsonb) INTO feat;
  IF (feat ->> 'meetings_limit') ~ '^[0-9]+$' THEN
    lim := greatest(1, least(24, (feat ->> 'meetings_limit')::integer));
  END IF;
  tz := coalesce((SELECT p.dnd_timezone FROM public.notification_user_prefs p WHERE p.user_id = p_user),
                 (SELECT public.notif_policy_view(public.notif_policy_raw()) ->> 'timezone'),
                 'Africa/Tripoli');
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = tz) THEN tz := 'Africa/Tripoli'; END IF;
  today := (now() AT TIME ZONE tz)::date;
  SELECT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'meetings' AND enabled) INTO avail;
  IF NOT avail THEN
    RETURN jsonb_build_object('available', false, 'source', NULL, 'timezone', tz, 'today', today::text, 'items', '[]'::jsonb, 'total', 0, 'more', 0);
  END IF;
  SELECT count(*)::integer INTO total FROM public.register_records r
    WHERE r.register_key = 'meetings' AND r.is_current
      AND left(coalesce(r.data ->> 'meeting_date', ''), 10) = today::text
      AND (r.data ->> 'organiser' = p_user::text OR (jsonb_typeof(r.data -> 'attendee_users') = 'array' AND r.data -> 'attendee_users' ? p_user::text));
  SELECT coalesce(jsonb_agg(o ORDER BY meeting_date), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object(
      'id', r.id::text,
      'title', left(coalesce(r.data ->> 'title', 'Meeting'), 80),
      'start_at', CASE WHEN coalesce(r.data ->> 'meeting_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}'
                       THEN (r.data ->> 'meeting_date')::timestamptz ELSE NULL END,
      'site_code', coalesce(s.site_code, ''),
      'link', '/registers/meetings/records/' || r.id::text,
      'now', CASE WHEN coalesce(r.data ->> 'meeting_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}'
                  THEN now() >= (r.data ->> 'meeting_date')::timestamptz AND now() < (r.data ->> 'meeting_date')::timestamptz + interval '1 hour'
                  ELSE false END
    ) AS o, r.data ->> 'meeting_date' AS meeting_date
    FROM public.register_records r LEFT JOIN public.sites s ON s.id = r.site_id
    WHERE r.register_key = 'meetings' AND r.is_current
      AND left(coalesce(r.data ->> 'meeting_date', ''), 10) = today::text
      AND (r.data ->> 'organiser' = p_user::text OR (jsonb_typeof(r.data -> 'attendee_users') = 'array' AND r.data -> 'attendee_users' ? p_user::text))
    ORDER BY r.data ->> 'meeting_date' LIMIT lim
  ) q;
  RETURN jsonb_build_object('available', true, 'source', 'meetings', 'timezone', tz, 'today', today::text,
                            'items', items, 'total', total, 'more', greatest(total - lim, 0));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)', 'my_day_meetings_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.my_day_meetings_json(uuid) TO pmis_app;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_meetings_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section my_day gains meetings_box and meetings_limit; my_day_meetings_json() added'),
        'The seventh My day box — today''s meetings from the meetings register (migration 10560, C5-13, contract 0.15.10560).');
