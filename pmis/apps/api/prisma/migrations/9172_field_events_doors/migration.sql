-- BR2 (P-M15 + P-L6): the field-events door needs the sites edit right, repeats the GPS accuracy (a fix needs a numeric accuracy_m) and fix-age gates (a fix cannot be dated more than 5 minutes ahead of the server),
-- checks crew members against the site's region (the error names no id) and bounds the payload (128 KB).
-- Body as in 3404 plus these checks. No new table, key or grant.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.field_event_record(p_site uuid, p_kind text, p_payload jsonb, p_snag uuid, p_event_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); st public.sites%ROWTYPE; regs int[]; nid uuid; ts timestamptz;
  cfg jsonb; max_acc numeric; max_age numeric; src jsonb; acc numeric; cap timestamptz; at_ts timestamptz; cid text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('crew_checkin', 'customer_signoff', 'field_completion') OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'kind is crew_checkin, customer_signoff or field_completion.'))));
  END IF;
  IF octet_length(p_payload::text) > 131072 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/payload', 'code', 'too_large', 'message', 'The payload is larger than 128 KB.'))));
  END IF;
  SELECT * INTO st FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (st.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  -- writing needs the edit right on sites in the site's region (view alone is not enough)
  regs := public.wf_actor_regions('sites', 'edit');
  IF regs IS NOT NULL AND NOT (st.region_id = ANY (regs)) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- GPS gates repeated at the door: accuracy and fix age against the field_checkin settings
  cfg := public.ui_features_json() -> 'field_checkin';
  max_acc := coalesce((cfg ->> 'max_gps_accuracy_m')::numeric, 100);
  max_age := coalesce((cfg ->> 'max_gps_age_seconds')::numeric, 300);
  FOR src IN SELECT x FROM (VALUES (CASE WHEN p_kind = 'crew_checkin' THEN p_payload END),
                                   (CASE WHEN p_kind = 'field_completion' THEN p_payload -> 'checkin' END)) v(x) WHERE x IS NOT NULL AND jsonb_typeof(x) = 'object' LOOP
    -- a fix (lat and lon) without a numeric accuracy_m is refused: the precision gate cannot be skipped by leaving the accuracy out (SEC-PL-3404)
    IF jsonb_typeof(src -> 'lat') = 'number' AND jsonb_typeof(src -> 'lon') = 'number' AND jsonb_typeof(src -> 'accuracy_m') IS DISTINCT FROM 'number' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
        jsonb_build_object('path', '/payload/accuracy_m', 'code', 'geofence_inaccurate', 'message', 'The GPS accuracy is required.'))));
    END IF;
    IF jsonb_typeof(src -> 'accuracy_m') = 'number' THEN
      acc := (src ->> 'accuracy_m')::numeric;
      IF acc < 0 OR acc > max_acc THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
          jsonb_build_object('path', '/payload/accuracy_m', 'code', 'geofence_inaccurate', 'message', 'GPS accuracy is outside the allowed limit.'))));
      END IF;
    END IF;
    IF jsonb_typeof(src -> 'lat') = 'number' AND jsonb_typeof(src -> 'lon') = 'number' THEN
      BEGIN cap := (src ->> 'gps_captured_at')::timestamptz; at_ts := (src ->> 'checked_in_at')::timestamptz;
      EXCEPTION WHEN others THEN cap := NULL; END;
      IF cap IS NULL OR at_ts IS NULL OR extract(epoch FROM (at_ts - cap)) > max_age OR extract(epoch FROM (at_ts - cap)) < -60
         OR cap > now() + interval '5 minutes' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
          jsonb_build_object('path', '/payload/gps_captured_at', 'code', 'geofence_stale', 'message', 'The GPS fix is missing or too old.'))));
      END IF;
    END IF;
    -- crew members must be active users in scope of the site's region; the error names no id
    IF jsonb_typeof(src -> 'crew_member_ids') = 'array' THEN
      FOR cid IN SELECT jsonb_array_elements_text(src -> 'crew_member_ids') LOOP
        IF cid !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           OR NOT public.wf_user_in_scope(cid::uuid, st.region_id) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
            jsonb_build_object('path', '/payload/crew_member_ids', 'code', 'crew_member_out_of_scope', 'message', 'A crew member is not available for this site.'))));
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  IF p_snag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.snags WHERE id = p_snag AND site_id = p_site) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/payload/snag_id', 'code', 'snag_site_mismatch', 'message', 'The snag does not belong to this site.'))));
  END IF;
  INSERT INTO public.field_events (site_id, region_id, snag_id, kind, payload, recorded_by, event_at)
  VALUES (p_site, st.region_id, p_snag, p_kind, p_payload, a, p_event_at)
  RETURNING id, created_at INTO nid, ts;
  PERFORM public.log_audit_write('field_event_recorded', 'site', p_site::text, NULL,
    jsonb_build_object('event_id', nid, 'kind', p_kind, 'snag_id', p_snag, 'event_at', p_event_at),
    'Field event received from the field outbox (GAP2-11, migration 3404).');
  RETURN jsonb_build_object('id', nid, 'site_id', p_site, 'region_id', st.region_id, 'snag_id', p_snag,
    'kind', p_kind, 'payload', p_payload, 'recorded_by', a, 'event_at', p_event_at,
    'recorded_at', ts, 'version', 1);
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.field_event_record(uuid, text, jsonb, uuid, timestamptz) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.field_event_record(uuid, text, jsonb, uuid, timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.field_event_record(uuid, text, jsonb, uuid, timestamptz) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.field_event_record(uuid, text, jsonb, uuid, timestamptz) TO pmis_app;
  END IF;
END $$;
