-- 2550_media_timelapse: N-131 Photo timelapse (setting media.timelapse, OFF by default).
-- Mirror: db/sql/2550_media_timelapse.sql (kept identical to prisma/migrations/2550_media_timelapse/migration.sql).
--
-- The timelapse screen is a read-only view over the Media gallery (Library > Media): the same items, the same visibility, no new table and no stored copy
-- of a photo. This migration adds only the switch and its limits:
--   1. one settings row `media.timelapse`: enabled (false), group_by (day, week, month), max_frames (10..200), include_snag_photos, frame_ms (300..5000).
--   2. media_timelapse_cfg() reads it with defaults; media_timelapse_state() is the screen read (any signed-in user), with version and can_edit.
--   3. admin_set_media_timelapse(body, reason, version): System Admin or a delegate of settings edit for all regions, a reason, If-Match, strict validation,
--      one audit row `media_timelapse_update`. Same shape as admin_set_media_geo.
-- EXECUTE goes to pmis_app only for media_timelapse_state() and admin_set_media_timelapse() (the admin_set_* convention). No table, policy, role or key
-- of the permission catalogue.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('media.timelapse', '{"enabled": false, "group_by": "day", "max_frames": 60, "include_snag_photos": true, "frame_ms": 900}'::jsonb,
        'N-131 photo timelapse: on/off (OFF by default), frame grouping, frame cap and speed. Changed only through admin_set_media_timelapse.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION media_timelapse_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce(CASE WHEN jsonb_typeof(s.v -> 'enabled') = 'boolean' THEN (s.v ->> 'enabled')::boolean END, false),
    'group_by', CASE WHEN s.v ->> 'group_by' IN ('day', 'week', 'month') THEN s.v ->> 'group_by' ELSE 'day' END,
    'max_frames', CASE WHEN jsonb_typeof(s.v -> 'max_frames') = 'number' AND (s.v ->> 'max_frames')::numeric BETWEEN 10 AND 200 THEN (s.v ->> 'max_frames')::numeric::int ELSE 60 END,
    'include_snag_photos', coalesce(CASE WHEN jsonb_typeof(s.v -> 'include_snag_photos') = 'boolean' THEN (s.v ->> 'include_snag_photos')::boolean END, true),
    'frame_ms', CASE WHEN jsonb_typeof(s.v -> 'frame_ms') = 'number' AND (s.v ->> 'frame_ms')::numeric BETWEEN 300 AND 5000 THEN (s.v ->> 'frame_ms')::numeric::int ELSE 900 END)
  FROM (SELECT (SELECT value FROM public.settings WHERE key = 'media.timelapse') AS v) s
$$;

CREATE OR REPLACE FUNCTION media_timelapse_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'media.timelapse';
  RETURN public.media_timelapse_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('media.timelapse'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_media_timelapse(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; res jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.'));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'group_by', 'max_frames', 'include_snag_photos', 'frame_ms') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40)));
    END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_body -> 'include_snag_photos') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled and include_snag_photos are true or false.'));
  END IF;
  IF p_body ->> 'group_by' IS NULL OR p_body ->> 'group_by' NOT IN ('day', 'week', 'month') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'group_by is day, week or month.'));
  END IF;
  IF NOT (CASE WHEN jsonb_typeof(p_body -> 'max_frames') = 'number' THEN (p_body ->> 'max_frames')::numeric = trunc((p_body ->> 'max_frames')::numeric)
                                                              AND (p_body ->> 'max_frames')::numeric BETWEEN 10 AND 200 ELSE false END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'max_frames is a whole number from 10 to 200.'));
  END IF;
  IF NOT (CASE WHEN jsonb_typeof(p_body -> 'frame_ms') = 'number' THEN (p_body ->> 'frame_ms')::numeric = trunc((p_body ->> 'frame_ms')::numeric)
                                                              AND (p_body ->> 'frame_ms')::numeric BETWEEN 300 AND 5000 ELSE false END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'frame_ms is a whole number from 300 to 5000.'));
  END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'group_by', p_body ->> 'group_by', 'max_frames', (p_body ->> 'max_frames')::int,
                            'include_snag_photos', (p_body ->> 'include_snag_photos')::boolean, 'frame_ms', (p_body ->> 'frame_ms')::int);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('media.timelapse', '{"enabled": false, "group_by": "day", "max_frames": 60, "include_snag_photos": true, "frame_ms": 900}'::jsonb,
          'N-131 photo timelapse. Changed only through admin_set_media_timelapse.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'media.timelapse' FOR UPDATE;
  cur := public.media_timelapse_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('media.timelapse') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the timelapse settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'media.timelapse';
  res := public.media_timelapse_state();
  PERFORM public.log_audit_write('media_timelapse_update', 'setting', 'media.timelapse', cur, public.media_timelapse_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['media_timelapse_cfg()', 'media_timelapse_state()', 'admin_set_media_timelapse(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION media_timelapse_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_media_timelapse(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION media_timelapse_cfg() FROM pmis_app;
  END IF;
END $$;
