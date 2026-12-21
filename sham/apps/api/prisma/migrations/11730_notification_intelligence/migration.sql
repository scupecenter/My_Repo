-- 11730_notification_intelligence: priority score, collapse of exact repeats,
-- per-user fatigue cap signal and explain-why over the one centralized
-- notifications unit (rules in notifications/notification-intelligence.ts).
-- Mirror: db/sql/11730_notification_intelligence.sql (byte-identical).
-- It never sends, suppresses or rewrites a notification; delivery stays with
-- the policy/personal/digest/quiet layers. Urgent and escalation kinds always
-- bypass collapse and the fatigue cap. Off by default; the setting changes
-- only through admin_set_notification_intelligence (System Admin or a
-- settings-edit delegate, reason, step-up at the API layer, If-Match,
-- audited). No new table, permission key, role or grant beyond the doors.
-- RESET: configuration (KEEP).

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('notifications.intelligence',
  '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75}}'::jsonb,
  'Notification intelligence (migration 11730): priority score, collapse, fatigue cap, explain-why. Off by default. Changed only through admin_set_notification_intelligence.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_notifications_intelligence ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_intelligence_update ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_intelligence_delete ON settings;
CREATE TRIGGER b_settings_notifications_intelligence BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'notifications.intelligence') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_intelligence_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.intelligence' OR NEW.key = 'notifications.intelligence') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_intelligence_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.intelligence') EXECUTE FUNCTION settings_guarded_keys();

-- Guarded: on a fresh install this migration runs before the registry (9639)
-- in lexical order, so 9898 declares the key there; on an existing install
-- the insert below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('notifications.intelligence', 'notifications', 'object', '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75}}'::jsonb, 'admin_set_notification_intelligence', '/settings/notifications', 'Notification intelligence: priority score, collapse of exact repeats, fatigue cap signal and explain-why (migration 11730). Off by default.', 'notification intelligence (11730): key seeded and declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["enabled","fatigue_cap_per_day"]}'::jsonb, '{"control":"json","section":"notifications/intelligence","label_en":"Notification intelligence","label_ar":"ذكاء الإشعارات","order":120}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/notifications","en":"Notification settings","ar":"إعدادات الإشعارات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

-- The setting as stored (only the door writes it); a damaged value reads as the default.
CREATE OR REPLACE FUNCTION public.notification_intelligence_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "fatigue_cap_per_day": 50, "collapse_window_minutes": 60, "urgent_score_floor": 80, "kind_weights": {"security_alert": 90, "approval_due": 70, "task_rejected": 60, "no_holder": 65, "sla_negative_duration": 75}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.intelligence';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.notification_intelligence_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'notifications.intelligence';
  RETURN public.notification_intelligence_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('notifications.intelligence'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_notification_intelligence(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The notification intelligence settings must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('enabled', 'fatigue_cap_per_day', 'collapse_window_minutes', 'urgent_score_floor', 'kind_weights');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'Notification intelligence is on or off.');
  END IF;
  IF jsonb_typeof(p_body -> 'fatigue_cap_per_day') <> 'number' OR (p_body ->> 'fatigue_cap_per_day')::numeric NOT BETWEEN 1 AND 10000
     OR (p_body ->> 'fatigue_cap_per_day')::numeric <> trunc((p_body ->> 'fatigue_cap_per_day')::numeric) THEN
    PERFORM public.wfe_err1('/fatigue_cap_per_day', 'invalid', 'The fatigue cap is a whole number from 1 to 10000.');
  END IF;
  IF jsonb_typeof(p_body -> 'collapse_window_minutes') <> 'number' OR (p_body ->> 'collapse_window_minutes')::numeric NOT BETWEEN 1 AND 10080
     OR (p_body ->> 'collapse_window_minutes')::numeric <> trunc((p_body ->> 'collapse_window_minutes')::numeric) THEN
    PERFORM public.wfe_err1('/collapse_window_minutes', 'invalid', 'The collapse window is a whole number of minutes from 1 to 10080.');
  END IF;
  IF jsonb_typeof(p_body -> 'urgent_score_floor') <> 'number' OR (p_body ->> 'urgent_score_floor')::numeric NOT BETWEEN 0 AND 100
     OR (p_body ->> 'urgent_score_floor')::numeric <> trunc((p_body ->> 'urgent_score_floor')::numeric) THEN
    PERFORM public.wfe_err1('/urgent_score_floor', 'invalid', 'The urgent score floor is a whole percent from 0 to 100.');
  END IF;
  IF jsonb_typeof(p_body -> 'kind_weights') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'kind_weights') e
                 WHERE jsonb_typeof(e.value) <> 'number' OR (e.value #>> '{}')::numeric NOT BETWEEN 0 AND 100) THEN
    PERFORM public.wfe_err1('/kind_weights', 'invalid', 'Kind weights map a kind to a whole percent from 0 to 100.');
  END IF;
  nxt := jsonb_build_object('enabled', (p_body -> 'enabled')::boolean,
                            'fatigue_cap_per_day', (p_body ->> 'fatigue_cap_per_day')::int,
                            'collapse_window_minutes', (p_body ->> 'collapse_window_minutes')::int,
                            'urgent_score_floor', (p_body ->> 'urgent_score_floor')::int,
                            'kind_weights', p_body -> 'kind_weights');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notifications.intelligence',
          '{"enabled":false,"fatigue_cap_per_day":50,"collapse_window_minutes":60,"urgent_score_floor":80,"kind_weights":{"security_alert":90,"approval_due":70,"task_rejected":60,"no_holder":65,"sla_negative_duration":75}}'::jsonb,
          'Notification intelligence (migration 11730). Changed only through admin_set_notification_intelligence.', now())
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notification_intelligence_cfg()', 'notification_intelligence_state()',
                           'admin_set_notification_intelligence(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.notification_intelligence_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_notification_intelligence(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION public.notification_intelligence_cfg() FROM pmis_app;
  END IF;
END $$;
