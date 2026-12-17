-- 12086_notification_intelligence_conflict: residual completion of the
-- notification intelligence layer (11730) and the offline conflict inbox.
-- Priority now also weighs recipient role and the linked task deadline, the
-- fatigue cap can be set per role, a smart send-time suggestion keeps
-- non-urgent delivery out of the quiet hours (suggestion only, nothing is
-- suppressed), and conflict_resolution_notify audits an offline conflict
-- resolution field by field and notifies the record owner through the one
-- centralized notifications unit (notify_one, dedupe window) when the stored
-- settings allow it. Off by default; no new table, permission key or role.
-- Mirror: db/sql/12086_notification_intelligence_conflict.sql (byte-identical).
-- RESET: configuration (KEEP).

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('notifications.intelligence', '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75},"role_weights":{"admin":5,"member":0},"deadline_window_hours":72,"deadline_boost":20,"fatigue_cap_by_role":{},"smart_send_time_enabled":false,"quiet_start_hour":22,"quiet_end_hour":7,"send_step_minutes":30,"max_defer_hours":12,"conflict_notify_owner":false,"conflict_dedupe_window_hours":24}'::jsonb,
  'Notification intelligence (migrations 11730, 12086): priority by kind/role/deadline, collapse, per-role fatigue cap, smart send-time, explain-why, conflict owner notify. Off by default. Changed only through admin_set_notification_intelligence.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Guarded: on a fresh install this migration runs before the registry (9639)
-- in lexical order, so 9898 declares the key with this final default there;
-- on an existing install the update below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
UPDATE public.settings_registry
   SET default_value = '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75},"role_weights":{"admin":5,"member":0},"deadline_window_hours":72,"deadline_boost":20,"fatigue_cap_by_role":{},"smart_send_time_enabled":false,"quiet_start_hour":22,"quiet_end_hour":7,"send_step_minutes":30,"max_defer_hours":12,"conflict_notify_owner":false,"conflict_dedupe_window_hours":24}'::jsonb,
       description = 'Notification intelligence: priority by kind/role/deadline, collapse of exact repeats, per-role fatigue cap, smart send-time within quiet hours, explain-why and offline-conflict owner notify (migrations 11730, 12086). Off by default.',
       updated_at = now()
 WHERE key = 'notifications.intelligence';
    $reg$;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.notification_intelligence_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75},"role_weights":{"admin":5,"member":0},"deadline_window_hours":72,"deadline_boost":20,"fatigue_cap_by_role":{},"smart_send_time_enabled":false,"quiet_start_hour":22,"quiet_end_hour":7,"send_step_minutes":30,"max_defer_hours":12,"conflict_notify_owner":false,"conflict_dedupe_window_hours":24}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.intelligence';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_notification_intelligence(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text; k text; lo numeric; hi numeric;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The notification intelligence settings must be an object.');
  END IF;
  -- A pre-12086 body stays valid: missing new keys take the stored/default value.
  p_body := public.notification_intelligence_cfg() || p_body;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('enabled', 'fatigue_cap_per_day', 'collapse_window_minutes', 'urgent_score_floor', 'kind_weights',
                     'role_weights', 'deadline_window_hours', 'deadline_boost', 'fatigue_cap_by_role',
                     'smart_send_time_enabled', 'quiet_start_hour', 'quiet_end_hour', 'send_step_minutes',
                     'max_defer_hours', 'conflict_notify_owner', 'conflict_dedupe_window_hours');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  FOREACH k IN ARRAY ARRAY['enabled', 'smart_send_time_enabled', 'conflict_notify_owner'] LOOP
    IF jsonb_typeof(p_body -> k) <> 'boolean' THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'This notification intelligence switch is on or off.');
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['fatigue_cap_per_day', 'collapse_window_minutes', 'urgent_score_floor',
                           'deadline_window_hours', 'deadline_boost', 'quiet_start_hour', 'quiet_end_hour',
                           'send_step_minutes', 'max_defer_hours', 'conflict_dedupe_window_hours'] LOOP
    lo := CASE k WHEN 'urgent_score_floor' THEN 0 WHEN 'deadline_boost' THEN 0
                 WHEN 'quiet_start_hour' THEN 0 WHEN 'quiet_end_hour' THEN 0 WHEN 'max_defer_hours' THEN 0 ELSE 1 END;
    hi := CASE k WHEN 'fatigue_cap_per_day' THEN 10000 WHEN 'collapse_window_minutes' THEN 10080
                 WHEN 'urgent_score_floor' THEN 100 WHEN 'deadline_window_hours' THEN 8760
                 WHEN 'deadline_boost' THEN 100 WHEN 'quiet_start_hour' THEN 23 WHEN 'quiet_end_hour' THEN 23
                 WHEN 'send_step_minutes' THEN 1440 WHEN 'max_defer_hours' THEN 168 ELSE 720 END;
    IF jsonb_typeof(p_body -> k) <> 'number' OR (p_body ->> k)::numeric NOT BETWEEN lo AND hi
       OR (p_body ->> k)::numeric <> trunc((p_body ->> k)::numeric) THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', format('This setting is a whole number from %s to %s.', lo, hi));
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['kind_weights', 'role_weights', 'fatigue_cap_by_role'] LOOP
    IF jsonb_typeof(p_body -> k) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> k) e
                   WHERE jsonb_typeof(e.value) <> 'number'
                      OR (e.value #>> '{}')::numeric NOT BETWEEN (CASE WHEN k = 'role_weights' THEN -100 WHEN k = 'fatigue_cap_by_role' THEN 1 ELSE 0 END)
                                                              AND (CASE WHEN k = 'fatigue_cap_by_role' THEN 10000 ELSE 100 END)) THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'This setting maps a name to a whole number in range.');
    END IF;
  END LOOP;
  nxt := p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notifications.intelligence', '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75},"role_weights":{"admin":5,"member":0},"deadline_window_hours":72,"deadline_boost":20,"fatigue_cap_by_role":{},"smart_send_time_enabled":false,"quiet_start_hour":22,"quiet_end_hour":7,"send_step_minutes":30,"max_defer_hours":12,"conflict_notify_owner":false,"conflict_dedupe_window_hours":24}'::jsonb,
          'Notification intelligence (migrations 11730, 12086). Changed only through admin_set_notification_intelligence.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.intelligence' FOR UPDATE;
  cur := public.notification_intelligence_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('notifications.intelligence') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the notification intelligence settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'notifications.intelligence';
  PERFORM public.log_audit_write('notification_intelligence_update', 'setting', 'notifications.intelligence', cur, public.notification_intelligence_cfg(), btrim(p_reason));
  RETURN public.notification_intelligence_state();
END $$;

-- Offline conflict resolution: audit the field choices and, when the stored
-- settings allow it, notify the record owner through the one centralized
-- notifications unit. The API layer plans/validates the choices first; this
-- door re-checks the switches server-side and never overwrites a record.
CREATE OR REPLACE FUNCTION public.conflict_resolution_notify(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; nid uuid; notified boolean := false;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR coalesce(p_body ->> 'record_ref', '') = ''
     OR (p_body ->> 'owner_user_id') IS NULL THEN
    PERFORM public.wfe_err1('/', 'invalid', 'A conflict resolution needs a record reference and an owner.');
  END IF;
  cfg := public.notification_intelligence_cfg();
  PERFORM public.log_audit_write('offline_conflict_resolved', 'record', p_body ->> 'record_ref',
    jsonb_build_object('server_version', p_body -> 'server_version', 'base_version', p_body -> 'base_version'),
    coalesce(p_body -> 'audit', p_body), NULL);
  IF coalesce((cfg ->> 'enabled')::boolean, false)
     AND coalesce((cfg ->> 'conflict_notify_owner')::boolean, false)
     AND coalesce((p_body ->> 'notify_owner')::boolean, false)
     AND (p_body ->> 'owner_user_id')::uuid <> public.app_actor() THEN
    nid := public.notify_one((p_body ->> 'owner_user_id')::uuid, 'followed_change',
      'Offline conflict resolved: ' || (p_body ->> 'record_ref'),
      'Field choices were resolved explicitly (mine/theirs/merge); attachments keep both versions. See the audit log.',
      nullif(p_body ->> 'link', ''), NULL, NULL, NULL, 'title_window',
      make_interval(hours => greatest(1, least(720, coalesce((cfg ->> 'conflict_dedupe_window_hours')::int, 24)))));
    notified := nid IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('audited', true, 'notified', notified,
                            'notification_id', nid, 'record_ref', p_body ->> 'record_ref');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notification_intelligence_cfg()',
                           'admin_set_notification_intelligence(jsonb,text,integer)',
                           'conflict_resolution_notify(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_set_notification_intelligence(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.conflict_resolution_notify(jsonb) TO pmis_app;
    REVOKE ALL ON FUNCTION public.notification_intelligence_cfg() FROM pmis_app;
  END IF;
END $$;
