-- 9659_notification_alert_dedupe (contract 0.15.9659): automation noise reduction on the ONE central
-- notifications path. Repeated alerts for the same state are grouped inside a window: the first is
-- delivered, repeats are recorded once as a `duplicate_grouped` decision and not delivered again.
-- Mirror: db/sql/9659_notification_alert_dedupe.sql (kept byte-identical).
--
-- Enforcement is one more BEFORE INSERT trigger on notifications, `zz_notifications_alert_dedupe`,
-- firing after the policy gate (0530) and the personal gate (0583, whose exact-unread dedupe is
-- unchanged), so every producer is governed and no parallel notification engine exists. Grouping is
-- per recipient over the admin-chosen keys (kind, title, link, task, channel, module, region; the
-- title/link/task carry the entity state), read or unread, anchored at the first delivered alert.
-- Urgent alerts (mandatory kinds, notif_kind_mandatory) and required escalation
-- (escalation_notice, sla_escalation) ALWAYS bypass grouping and are never suppressed; the admin
-- door refuses urgent_bypass = false. Everything is OFF by default: the setting
-- notifications.alert_dedupe is {"version": 0, "enabled": false, "window_minutes": 60,
-- "grouping_keys": ["kind", "title", "link"], "urgent_bypass": true} (admin door, reason, If-Match,
-- audited). While off, delivery is exactly as before. Channels stay off by default; nothing here
-- switches a channel on. No new table, permission or grant beyond the doors below.
-- The admin read also returns the last-24-hours metrics (delivered, grouped, noise removed %,
-- escalation delivered/grouped; escalation grouped is always 0 by construction).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.alert_dedupe',
        '{"version": 0, "enabled": false, "window_minutes": 60, "grouping_keys": ["kind", "title", "link"], "urgent_bypass": true}'::jsonb,
        '9659: grouping of repeated same-state alerts on the central notifications path. Off by default; urgent and escalation always bypass.', now())
ON CONFLICT (key) DO NOTHING;

-- The grouped repeat is its own decision reason, shown to the person like the other reasons.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.notification_decisions'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%reason%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.notification_decisions DROP CONSTRAINT %I', c); END IF;
  ALTER TABLE public.notification_decisions
    ADD CONSTRAINT notification_decisions_reason_ck
    CHECK (reason IN ('type_off', 'duplicate', 'quiet_mail', 'duplicate_grouped'));
END $$;

CREATE OR REPLACE FUNCTION notif_alert_dedupe_metrics(p_hours integer DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE delivered integer; grouped integer; esc_delivered integer; esc_grouped integer; hrs integer;
BEGIN
  hrs := least(greatest(coalesce(p_hours, 24), 1), 720);
  SELECT count(*)::integer INTO delivered FROM public.notifications
   WHERE created_at > now() - hrs * interval '1 hour';
  SELECT count(*)::integer INTO grouped FROM public.notification_decisions
   WHERE reason = 'duplicate_grouped' AND created_at > now() - hrs * interval '1 hour';
  SELECT count(*)::integer INTO esc_delivered FROM public.notifications
   WHERE kind IN ('escalation_notice', 'sla_escalation') AND created_at > now() - hrs * interval '1 hour';
  SELECT count(*)::integer INTO esc_grouped FROM public.notification_decisions
   WHERE reason = 'duplicate_grouped' AND kind IN ('escalation_notice', 'sla_escalation')
     AND created_at > now() - hrs * interval '1 hour';
  RETURN jsonb_build_object(
    'hours', hrs, 'delivered', delivered, 'grouped', grouped,
    'noise_removed_pct', CASE WHEN delivered + grouped = 0 THEN 0
                          ELSE round(100.0 * grouped / (delivered + grouped), 2) END,
    'escalation_delivered', esc_delivered, 'escalation_grouped', esc_grouped,
    'lost_escalation', esc_grouped);
END $$;

CREATE OR REPLACE FUNCTION notif_alert_dedupe_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.alert_dedupe';
  RETURN jsonb_build_object('version', coalesce((v ->> 'version')::integer, 0),
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'window_minutes', coalesce((v ->> 'window_minutes')::integer, 60),
    'grouping_keys', coalesce(v -> 'grouping_keys', '["kind", "title", "link"]'::jsonb),
    'urgent_bypass', true,
    'metrics', public.notif_alert_dedupe_metrics(24));
END $$;

CREATE OR REPLACE FUNCTION notif_alert_dedupe_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; en boolean; win integer; keys jsonb; k text; seen text[] := '{}';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the settings must be an object' USING ERRCODE = 'check_violation'; END IF;
  IF p_cfg ? 'urgent_bypass' AND coalesce((p_cfg ->> 'urgent_bypass')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'urgent alerts and required escalation always bypass grouping' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notifications.alert_dedupe', '{"version": 0, "enabled": false, "window_minutes": 60, "grouping_keys": ["kind", "title", "link"], "urgent_bypass": true}'::jsonb, '9659', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.alert_dedupe' FOR UPDATE;
  bef := public.notif_alert_dedupe_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  en := CASE WHEN jsonb_typeof(p_cfg -> 'enabled') = 'boolean' THEN (p_cfg ->> 'enabled')::boolean ELSE (bef ->> 'enabled')::boolean END;
  win := CASE WHEN jsonb_typeof(p_cfg -> 'window_minutes') = 'number' THEN (p_cfg ->> 'window_minutes')::integer ELSE (bef ->> 'window_minutes')::integer END;
  keys := CASE WHEN jsonb_typeof(p_cfg -> 'grouping_keys') = 'array' THEN p_cfg -> 'grouping_keys' ELSE bef -> 'grouping_keys' END;
  IF win NOT BETWEEN 1 AND 10080 THEN RAISE EXCEPTION 'window_minutes must be 1 to 10080' USING ERRCODE = 'check_violation'; END IF;
  IF jsonb_array_length(keys) NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'grouping_keys must name 1 to 7 keys' USING ERRCODE = 'check_violation'; END IF;
  FOR k IN SELECT jsonb_array_elements_text(keys) LOOP
    IF k NOT IN ('kind', 'title', 'link', 'task', 'channel', 'module', 'region') THEN
      RAISE EXCEPTION 'unknown grouping key %', k USING ERRCODE = 'check_violation';
    END IF;
    IF k = ANY (seen) THEN RAISE EXCEPTION 'grouping key % is repeated', k USING ERRCODE = 'check_violation'; END IF;
    seen := seen || k;
  END LOOP;
  UPDATE public.settings SET value = jsonb_build_object('version', (bef ->> 'version')::integer + 1,
    'enabled', en, 'window_minutes', win, 'grouping_keys', keys, 'urgent_bypass', true),
    updated_at = now() WHERE key = 'notifications.alert_dedupe';
  PERFORM public.log_audit_write('notification_alert_dedupe_update', 'setting', 'notifications.alert_dedupe',
    bef - 'metrics', public.notif_alert_dedupe_get() - 'metrics', p_reason);
  RETURN public.notif_alert_dedupe_get();
END $$;

-- The grouping gate. Off, urgent (mandatory) and escalation rows pass untouched, always.
CREATE OR REPLACE FUNCTION notifications_alert_dedupe_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; win integer; keys text[]; at timestamptz := coalesce(NEW.created_at, now());
BEGIN
  IF NEW.kind IN ('escalation_notice', 'sla_escalation') THEN RETURN NEW; END IF;
  IF public.notif_kind_mandatory(NEW.kind) THEN RETURN NEW; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.alert_dedupe';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN NEW; END IF;
  win := CASE WHEN (cfg ->> 'window_minutes') ~ '^[0-9]{1,5}$' THEN (cfg ->> 'window_minutes')::integer ELSE 60 END;
  IF win < 1 THEN RETURN NEW; END IF;
  SELECT ARRAY(SELECT jsonb_array_elements_text(coalesce(cfg -> 'grouping_keys', '["kind", "title", "link"]'::jsonb))) INTO keys;
  IF EXISTS (
       SELECT 1 FROM public.notifications x
       WHERE x.user_id = NEW.user_id
         AND x.created_at > at - win * interval '1 minute' AND x.created_at <= at
         AND (NOT ('kind' = ANY (keys)) OR x.kind = NEW.kind)
         AND (NOT ('title' = ANY (keys)) OR x.title = NEW.title)
         AND (NOT ('link' = ANY (keys)) OR x.link IS NOT DISTINCT FROM NEW.link)
         AND (NOT ('task' = ANY (keys)) OR x.task_id IS NOT DISTINCT FROM NEW.task_id)
         AND (NOT ('channel' = ANY (keys)) OR x.channel = NEW.channel)
         AND (NOT ('module' = ANY (keys)) OR x.module_key IS NOT DISTINCT FROM NEW.module_key)
         AND (NOT ('region' = ANY (keys)) OR x.region_id IS NOT DISTINCT FROM NEW.region_id)) THEN
    INSERT INTO public.notification_decisions (user_id, kind, channel, reason, title, link)
    VALUES (NEW.user_id, NEW.kind, NEW.channel::text, 'duplicate_grouped', left(NEW.title, 300), NEW.link);
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS zz_notifications_alert_dedupe ON notifications;
CREATE TRIGGER zz_notifications_alert_dedupe BEFORE INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION notifications_alert_dedupe_gate();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_alert_dedupe_metrics(integer)', 'notif_alert_dedupe_get()',
    'notif_alert_dedupe_set(jsonb,integer,text)', 'notifications_alert_dedupe_gate()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON settings, notifications TO pmis_definer;
  GRANT SELECT, INSERT ON notification_decisions TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_alert_dedupe_get(), notif_alert_dedupe_set(jsonb, integer, text) TO pmis_app;
  END IF;
END $$;

-- Settings registry (9639-9658): declare the three notification settings keys this carrier seeds
-- (notifications.quiet_summary and notifications.channel_failure in 9652,
-- notifications.alert_dedupe above) so the completeness check stays empty and an admin sees
-- them in one place. Defaults are the seed defaults; everything is off by default. No value
-- changes and an admin-set value is never touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('notifications.quiet_summary', 'notifications', 'object', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb, 'notif_quiet_summary_set', '/settings/notifications', 'Quiet-time summary of held channel deliveries and the channel copy of the digests (migration 9652). Both off by default.',
   'notification alert dedupe (9659): carrier-seeded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","quiet_summary","channel_digest"]}'::jsonb, '{"control":"json","section":"notifications/alerts","label_en":"Quiet-time summary and channel digest","label_ar":"ملخص وقت الهدوء وملخص القنوات","order":210}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/notification-quiet-summary","en":"Quiet-time summary settings","ar":"إعدادات ملخص وقت الهدوء"}]'::jsonb),
  ('notifications.channel_failure', 'notifications', 'object', '{"enabled":false,"escalate_after_dead":1,"notify_system_admins":true,"automation_event":true}'::jsonb, 'notif_channel_failure_set', '/settings/notifications', 'Feed dead channel deliveries to escalation (migrations 4038/9652). Off by default.',
   'notification alert dedupe (9659): carrier-seeded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","escalate_after_dead"]}'::jsonb, '{"control":"json","section":"notifications/alerts","label_en":"Channel-failure feed","label_ar":"تغذية فشل القنوات","order":211}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/notification-channel-failure","en":"Channel-failure settings","ar":"إعدادات فشل القنوات"}]'::jsonb),
  ('notifications.alert_dedupe', 'notifications', 'object', '{"version": 0, "enabled": false, "window_minutes": 60, "grouping_keys": ["kind", "title", "link"], "urgent_bypass": true}'::jsonb, 'notif_alert_dedupe_set', '/settings/notifications', 'Group repeated same-state alerts inside a window (migration 9659). Off by default; urgent alerts and required escalation always bypass grouping.',
   'notification alert dedupe (9659): carrier-seeded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","window_minutes","grouping_keys","urgent_bypass"]}'::jsonb, '{"control":"json","section":"notifications/alerts","label_en":"Repeated-alert grouping","label_ar":"تجميع التنبيهات المتكررة","order":212}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/notification-alert-dedupe","en":"Repeated-alert grouping settings","ar":"إعدادات تجميع التنبيهات المتكررة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
