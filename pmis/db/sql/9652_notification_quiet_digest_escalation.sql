-- 9652_notification_quiet_digest_escalation (contract 0.15.9652): the quiet-time summary, the channel
-- digest with a personal digest schedule, and per-step escalation channel/method with quiet-hours
-- respect, on the ONE channel store of this carrier (4038 outbound_channels, 4039 to-recipient,
-- 9651 personal per-type choices). No second channel table, no second personal-choice store.
-- Mirror: db/sql/9652_notification_quiet_digest_escalation.sql (kept byte-identical).
--
-- Everything is OFF by default and nothing is activated: the setting notifications.quiet_summary is
-- {"version": 0, "quiet_summary": false, "channel_digest": false} (admin door, reason, If-Match,
-- audited; channel_digest_hour/weekday/channels join it with today's defaults), a personal digest
-- hour/weekday is NULL (= the organisation policy), and an escalation step defaults to
-- method in_app_only, channels [in_app], respect_quiet_hours false, quiet_hours_action defer, so
-- existing steps behave exactly as before (1008).
--
-- QUIET-TIME SUMMARY. Quiet time (0583) already holds a person's channel deliveries (4038 held_since).
-- When quiet time has ended and a person has 2 or more held notices to their own number (4039), the
-- hourly tick marks those deliveries blocked and writes ONE in-app quiet_summary notice (count by
-- type, link to the bell) that also goes to the person's own channels through the same checks
-- (master switch, channel on, to_recipient on, valid profile phone, no opt-out, the 9651 personal
-- choice). A person with no channel gets the same summary for 2 or more unread bell notices that
-- arrived in their quiet time. Mandatory kinds are never held, counted or merged; shared
-- destinations are untouched; the originals stay readable.
-- CHANNEL DIGEST. With channel_digest on, the daily/weekly digest notices of the last 36 hours also
-- go to the person's own channels once, at the person's digest hour (and weekday for weekly), else
-- the admin hour/weekday, else the policy digest hour. The admin channel list is honoured for the
-- own-number channels (whatsapp/sms, the 4039 store); telegram stays an organisation destination and
-- web_push stays governed by push_due and the 9651 choice.
-- ESCALATION (1008, extended in place). A step may carry channels (in_app, sms, whatsapp, telegram,
-- web_push, webhook, chat, custom_*; stored as chosen), method (in_app_only default, or
-- in_app_and_channels: the escalation notice also goes to the recipient's own whatsapp/sms when the
-- step lists them, through the same own-channel checks), respect_quiet_hours (default false) and
-- quiet_hours_action (defer default: while the recipient is in quiet time the escalation waits for
-- a later tick, mandatory kinds never wait; in_app_only: the bell notice is written, the channel
-- copy is skipped). Empty steps still means escalation is off.
-- Both ticks are skipped while the notification policy is off (quiet tick) and change no record,
-- permission or grant beyond the doors below; no mail is touched.

ALTER TABLE notification_user_prefs ADD COLUMN IF NOT EXISTS digest_hour smallint CHECK (digest_hour BETWEEN 0 AND 23);
ALTER TABLE notification_user_prefs ADD COLUMN IF NOT EXISTS digest_weekday smallint CHECK (digest_weekday BETWEEN 0 AND 6);
ALTER TABLE notification_user_prefs DROP CONSTRAINT IF EXISTS notification_user_prefs_channel_optout_ck;
ALTER TABLE notification_user_prefs ADD CONSTRAINT notification_user_prefs_channel_optout_ck
  CHECK (channel_optout <@ ARRAY['whatsapp', 'sms', 'telegram', 'web_push']::text[]);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.quiet_summary', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb,
        '9652: the quiet-time summary of held channel deliveries and the channel copy of the digests. Both off by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION notif_quiet_summary_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.quiet_summary';
  RETURN jsonb_build_object('version', coalesce((v ->> 'version')::integer, 0),
    'quiet_summary', coalesce((v ->> 'quiet_summary')::boolean, false),
    'channel_digest', coalesce((v ->> 'channel_digest')::boolean, false),
    'channel_digest_hour', coalesce((v ->> 'channel_digest_hour')::integer,
      (public.notif_policy_view(public.notif_policy_raw()) ->> 'digest_hour')::integer, 8),
    'channel_digest_weekday', coalesce((v ->> 'channel_digest_weekday')::integer, 1),
    'channel_digest_channels', coalesce(v -> 'channel_digest_channels', '["whatsapp", "sms"]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION notif_quiet_summary_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; q boolean; d boolean; hr integer; wd integer; chans jsonb; c text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the settings must be an object' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('notifications.quiet_summary', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb, '9652', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.quiet_summary' FOR UPDATE;
  bef := public.notif_quiet_summary_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  q := CASE WHEN jsonb_typeof(p_cfg -> 'quiet_summary') = 'boolean' THEN (p_cfg ->> 'quiet_summary')::boolean ELSE (bef ->> 'quiet_summary')::boolean END;
  d := CASE WHEN jsonb_typeof(p_cfg -> 'channel_digest') = 'boolean' THEN (p_cfg ->> 'channel_digest')::boolean ELSE (bef ->> 'channel_digest')::boolean END;
  hr := CASE WHEN jsonb_typeof(p_cfg -> 'channel_digest_hour') = 'number' THEN (p_cfg ->> 'channel_digest_hour')::integer ELSE (bef ->> 'channel_digest_hour')::integer END;
  wd := CASE WHEN jsonb_typeof(p_cfg -> 'channel_digest_weekday') = 'number' THEN (p_cfg ->> 'channel_digest_weekday')::integer ELSE (bef ->> 'channel_digest_weekday')::integer END;
  chans := CASE WHEN jsonb_typeof(p_cfg -> 'channel_digest_channels') = 'array' THEN p_cfg -> 'channel_digest_channels' ELSE bef -> 'channel_digest_channels' END;
  IF hr NOT BETWEEN 0 AND 23 THEN RAISE EXCEPTION 'channel digest hour must be 0 to 23' USING ERRCODE = 'check_violation'; END IF;
  IF wd NOT BETWEEN 0 AND 6 THEN RAISE EXCEPTION 'channel digest weekday must be 0 to 6' USING ERRCODE = 'check_violation'; END IF;
  FOR c IN SELECT jsonb_array_elements_text(chans) LOOP
    IF c NOT IN ('sms', 'whatsapp', 'telegram', 'web_push') THEN RAISE EXCEPTION 'unknown channel digest channel %', c USING ERRCODE = 'check_violation'; END IF;
  END LOOP;
  UPDATE public.settings SET value = jsonb_build_object('version', (bef ->> 'version')::integer + 1,
    'quiet_summary', q, 'channel_digest', d, 'channel_digest_hour', hr, 'channel_digest_weekday', wd,
    'channel_digest_channels', chans), updated_at = now() WHERE key = 'notifications.quiet_summary';
  PERFORM public.log_audit_write('notification_quiet_summary_update', 'setting', 'notifications.quiet_summary', bef, public.notif_quiet_summary_get(), p_reason);
  RETURN public.notif_quiet_summary_get();
END $$;

-- Channel-failure feed settings (4038 setting notifications.channel_failure, complete settings):
-- the admin door for the feed that was seeded off in 4038. Off by default; audited, reason, If-Match.
CREATE OR REPLACE FUNCTION notif_channel_failure_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.channel_failure';
  RETURN jsonb_build_object('version', coalesce((v ->> 'version')::integer, 0),
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'escalate_after_dead', coalesce((v ->> 'escalate_after_dead')::integer, 1),
    'notify_system_admins', coalesce((v ->> 'notify_system_admins')::boolean, true),
    'automation_event', coalesce((v ->> 'automation_event')::boolean, true));
END $$;

CREATE OR REPLACE FUNCTION notif_channel_failure_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; en boolean; after_n integer; notify_admins boolean; auto_ev boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the settings must be an object' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notifications.channel_failure', '{"enabled":false,"escalate_after_dead":1,"notify_system_admins":true,"automation_event":true}'::jsonb,
          'Feed dead channel deliveries to escalation (off by default).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.channel_failure' FOR UPDATE;
  bef := public.notif_channel_failure_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  en := CASE WHEN jsonb_typeof(p_cfg -> 'enabled') = 'boolean' THEN (p_cfg ->> 'enabled')::boolean ELSE (bef ->> 'enabled')::boolean END;
  after_n := CASE WHEN jsonb_typeof(p_cfg -> 'escalate_after_dead') = 'number' THEN (p_cfg ->> 'escalate_after_dead')::integer ELSE (bef ->> 'escalate_after_dead')::integer END;
  notify_admins := CASE WHEN jsonb_typeof(p_cfg -> 'notify_system_admins') = 'boolean' THEN (p_cfg ->> 'notify_system_admins')::boolean ELSE (bef ->> 'notify_system_admins')::boolean END;
  auto_ev := CASE WHEN jsonb_typeof(p_cfg -> 'automation_event') = 'boolean' THEN (p_cfg ->> 'automation_event')::boolean ELSE (bef ->> 'automation_event')::boolean END;
  IF after_n NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'escalate_after_dead must be 1 to 100' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', (bef ->> 'version')::integer + 1,
    'enabled', en, 'escalate_after_dead', after_n, 'notify_system_admins', notify_admins,
    'automation_event', auto_ev), updated_at = now() WHERE key = 'notifications.channel_failure';
  PERFORM public.log_audit_write('notification_channel_failure_update', 'setting', 'notifications.channel_failure', bef, public.notif_channel_failure_get(), p_reason);
  RETURN public.notif_channel_failure_get();
END $$;

-- Personal digest schedule (own row only; NULL hour/weekday = the organisation policy).
CREATE OR REPLACE FUNCTION notif_my_digest_schedule_set(p_hour integer, p_weekday integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'personal notification settings are switched off by the administrator' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_hour IS NOT NULL AND p_hour NOT BETWEEN 0 AND 23 THEN RAISE EXCEPTION 'digest hour must be 0 to 23' USING ERRCODE = 'check_violation'; END IF;
  IF p_weekday IS NOT NULL AND p_weekday NOT BETWEEN 0 AND 6 THEN RAISE EXCEPTION 'digest weekday must be 0 to 6' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.notification_user_prefs (user_id, digest_hour, digest_weekday) VALUES (a, p_hour, p_weekday)
  ON CONFLICT (user_id) DO UPDATE SET digest_hour = EXCLUDED.digest_hour, digest_weekday = EXCLUDED.digest_weekday;
  RETURN jsonb_build_object('digest_hour', p_hour, 'digest_weekday', p_weekday);
END $$;

-- Is the channel copy of a digest due for this person now (personal hour/weekday, else the admin
-- setting, else the policy digest hour)? Daily: at/after the hour. Weekly: on the weekday, at/after the hour.
CREATE OR REPLACE FUNCTION notif_my_digest_schedule_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.notification_user_prefs%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.notification_user_prefs x WHERE x.user_id = a;
  RETURN jsonb_build_object('digest_hour', p.digest_hour, 'digest_weekday', p.digest_weekday);
END $$;

CREATE OR REPLACE FUNCTION notif_digest_due_for(p_user uuid, p_kind text, p_at timestamptz DEFAULT now()) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.notif_policy_view(public.notif_policy_raw()); cfg jsonb; tz text; loc timestamp;
  hr integer; wd integer; p public.notification_user_prefs%ROWTYPE;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.quiet_summary';
  SELECT * INTO p FROM public.notification_user_prefs x WHERE x.user_id = p_user;
  hr := coalesce(p.digest_hour, (cfg ->> 'channel_digest_hour')::integer, (pol ->> 'digest_hour')::integer, 8);
  wd := coalesce(p.digest_weekday, (cfg ->> 'channel_digest_weekday')::integer, 1);
  tz := coalesce(p.dnd_timezone, pol ->> 'timezone', 'UTC');
  BEGIN loc := p_at AT TIME ZONE tz; EXCEPTION WHEN others THEN loc := p_at AT TIME ZONE 'UTC'; END;
  IF extract(hour FROM loc)::integer < hr THEN RETURN false; END IF;
  IF p_kind = 'weekly' AND extract(dow FROM loc)::integer <> wd THEN RETURN false; END IF;
  RETURN true;
END $$;

-- One delivery per own channel for a notice of a person (the checks of the 4039 recipient enqueue,
-- plus the 9651 personal choice). p_channels, when given, restricts the own-number channels (the
-- escalation step list); for a digest notice the admin channel list restricts them instead.
-- Nothing while the master switch is off.
CREATE OR REPLACE FUNCTION notif_enqueue_own_channels(p_notification uuid, p_channels text[] DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nt record; ch text; pl jsonb; optout text[]; c integer; n integer := 0; allowed text[];
BEGIN
  -- grant-gate: internal enqueue called only from definer tick/trigger functions; no EXECUTE grant to the app role.
  IF NOT public.outbound_enabled_now() THEN RETURN 0; END IF;
  SELECT * INTO nt FROM public.notifications WHERE id = p_notification;
  IF nt.id IS NULL OR public.outbound_user_number(nt.user_id) IS NULL THEN RETURN 0; END IF;
  allowed := p_channels;
  IF allowed IS NULL AND nt.kind IN ('daily_digest', 'weekly_digest') THEN
    SELECT ARRAY(SELECT jsonb_array_elements_text(coalesce(value -> 'channel_digest_channels', '["whatsapp", "sms"]'::jsonb)))
      INTO allowed FROM public.settings WHERE key = 'notifications.quiet_summary';
  END IF;
  SELECT x.channel_optout INTO optout FROM public.notification_user_prefs x WHERE x.user_id = nt.user_id;
  pl := jsonb_build_object('event', nt.kind, 'title', left(nt.title, 300), 'notification_id', nt.id, 'task_id', nt.task_id, 'link', nt.link, 'at', nt.created_at);
  FOR ch IN SELECT c0.channel FROM public.outbound_channels c0 WHERE c0.enabled AND c0.to_recipient AND c0.channel IN ('whatsapp', 'sms')
              AND (allowed IS NULL OR c0.channel = ANY (allowed)) LOOP
    IF optout IS NOT NULL AND ch = ANY (optout) THEN CONTINUE; END IF;
    IF NOT public.notif_personal_channel_on(nt.user_id, nt.kind, ch) THEN CONTINUE; END IF;
    INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, channel, recipient_id)
    VALUES (NULL, nt.kind, nt.id, pl, ch, nt.user_id) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  RETURN n;
END $$;

-- The hourly step. Returns the number of summaries and channel digests written.
CREATE OR REPLACE FUNCTION notif_quiet_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; u record; nid uuid; n integer := 0; v_body text; v_total integer; nt record;
BEGIN
  -- Door rule: only the signed notification_policy job (JobsService.policyStep) may run the tick.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'notification_policy' THEN
    RAISE EXCEPTION '%: only the notification_policy job may call it', 'notif_quiet_tick' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((public.notif_policy_view(public.notif_policy_raw()) ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.quiet_summary';
  IF cfg IS NULL THEN RETURN 0; END IF;
  IF coalesce((cfg ->> 'quiet_summary')::boolean, false) AND public.outbound_enabled_now() THEN
    FOR u IN
      SELECT l.recipient_id AS user_id, count(DISTINCT l.notification_id)::integer AS held_n
      FROM public.outbound_deliveries l
      JOIN public.users x ON x.id = l.recipient_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
      WHERE l.status = 'queued' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL AND l.recipient_id IS NOT NULL
        AND NOT public.notif_kind_mandatory(l.event) AND NOT public.notif_user_quiet(l.recipient_id, p_now)
      GROUP BY l.recipient_id HAVING count(DISTINCT l.notification_id) >= 2
    LOOP
      SELECT string_agg(coalesce(cat.label, k.event) || ': ' || k.c::text, ', ' ORDER BY k.c DESC, k.event), sum(k.c)::integer INTO v_body, v_total
      FROM (SELECT l.event, count(DISTINCT l.notification_id) AS c FROM public.outbound_deliveries l
             WHERE l.recipient_id = u.user_id AND l.status = 'queued' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL
               AND NOT public.notif_kind_mandatory(l.event) GROUP BY l.event) k
      LEFT JOIN LATERAL (SELECT t ->> 'label_en' AS label FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = k.event LIMIT 1) cat ON true;
      UPDATE public.outbound_deliveries l SET status = 'blocked', held_since = NULL, last_error = 'merged into the quiet-time summary'
       WHERE l.recipient_id = u.user_id AND l.status = 'queued' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL AND NOT public.notif_kind_mandatory(l.event);
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (u.user_id, 'in_app', 'quiet_summary', 'While you were away: ' || v_total::text, v_body || '. Open the bell to read them.', '/notifications', 'sites')
      RETURNING id INTO nid;
      n := n + 1;
      PERFORM public.notif_enqueue_own_channels(nid);
    END LOOP;
  END IF;
  -- Bell notices of a person who has no channel: the same summary for the unread, non-mandatory
  -- notices that arrived during the person's own quiet time since their last quiet_summary
  -- (else 7 days), 2 or more. A person who got a summary above has the cursor moved to it.
  IF coalesce((cfg ->> 'quiet_summary')::boolean, false) THEN
    FOR u IN SELECT p.user_id FROM public.notification_user_prefs p JOIN public.users x ON x.id = p.user_id
              WHERE x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass ORDER BY p.user_id
    LOOP
      IF public.notif_user_quiet(u.user_id, p_now) THEN CONTINUE; END IF;
      SELECT count(*)::integer, string_agg(coalesce(k.label, k.kind) || ': ' || k.c::text, ', ' ORDER BY k.c DESC, k.kind) INTO v_total, v_body
      FROM (SELECT h.kind, count(*) AS c, (SELECT t ->> 'label_en' FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = h.kind LIMIT 1) AS label
              FROM public.notifications h
             WHERE h.user_id = u.user_id AND h.channel = 'in_app' AND h.read_at IS NULL AND h.kind NOT IN ('quiet_summary', 'escalation_notice') AND NOT public.notif_kind_mandatory(h.kind)
               AND h.created_at > coalesce((SELECT max(q.created_at) FROM public.notifications q WHERE q.user_id = u.user_id AND q.kind = 'quiet_summary'), p_now - interval '7 days')
               AND h.created_at <= p_now AND public.notif_user_quiet(u.user_id, h.created_at)
             GROUP BY h.kind) k;
      IF coalesce(v_total, 0) < 2 THEN CONTINUE; END IF;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (u.user_id, 'in_app', 'quiet_summary', 'While you were away: ' || v_total::text, v_body || '. Open the bell to read them.', '/notifications', 'sites');
      n := n + 1;
    END LOOP;
  END IF;
  IF coalesce((cfg ->> 'channel_digest')::boolean, false) AND public.outbound_enabled_now() THEN
    FOR nt IN SELECT x.id FROM public.notifications x
               WHERE x.kind IN ('daily_digest', 'weekly_digest') AND x.created_at >= p_now - interval '36 hours'
                 AND public.notif_digest_due_for(x.user_id, CASE x.kind WHEN 'weekly_digest' THEN 'weekly' ELSE 'daily' END, p_now)
                 AND NOT EXISTS (SELECT 1 FROM public.outbound_deliveries l WHERE l.notification_id = x.id AND l.destination_id IS NULL)
    LOOP
      n := n + public.notif_enqueue_own_channels(nt.id);
    END LOOP;
  END IF;
  RETURN n;
END $$;

-- Escalation (1008) with the per-step channel/method and quiet-hours settings. Defaults keep the
-- 1008 behaviour exactly: in_app only, quiet hours not respected by the escalation itself.
CREATE OR REPLACE FUNCTION notif_escalation_set(p_steps jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; s jsonb; clean jsonb := '[]'::jsonb; v_kind text; v_h integer; v_m integer; v_role text;
  v_method text; v_respect boolean; v_action text; v_channels jsonb; ch text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_steps) <> 'array' OR jsonb_array_length(p_steps) > 20 THEN RAISE EXCEPTION 'steps must be a list of at most 20' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('notifications.escalation', '{"version": 0, "steps": []}'::jsonb, 'FINAL-T5 (b)', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.escalation' FOR UPDATE;
  bef := public.notif_escalation_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  FOR s IN SELECT x FROM jsonb_array_elements(p_steps) x LOOP
    IF jsonb_typeof(s) <> 'object' THEN RAISE EXCEPTION 'a step must be an object' USING ERRCODE = 'check_violation'; END IF;
    v_kind := s ->> 'kind';
    IF v_kind IS NULL OR v_kind !~ '^[a-z][a-z0-9_]{0,60}$' OR v_kind IN ('escalation_notice', 'daily_digest', 'weekly_digest', 'approval_digest') THEN RAISE EXCEPTION 'unknown or not escalatable kind' USING ERRCODE = 'check_violation'; END IF;
    v_h := CASE WHEN (s ->> 'after_hours') ~ '^[0-9]{1,3}$' THEN (s ->> 'after_hours')::integer ELSE 0 END;
    IF v_h NOT BETWEEN 1 AND 720 THEN RAISE EXCEPTION 'after_hours is 1 to 720' USING ERRCODE = 'check_violation'; END IF;
    v_method := coalesce(nullif(s ->> 'method', ''), 'in_app_only');
    IF v_method NOT IN ('in_app_only', 'in_app_and_channels') THEN RAISE EXCEPTION 'unknown escalation method' USING ERRCODE = 'check_violation'; END IF;
    v_respect := CASE WHEN jsonb_typeof(s -> 'respect_quiet_hours') = 'boolean' THEN (s ->> 'respect_quiet_hours')::boolean ELSE false END;
    v_action := coalesce(nullif(s ->> 'quiet_hours_action', ''), 'defer');
    IF v_action NOT IN ('defer', 'in_app_only') THEN RAISE EXCEPTION 'unknown quiet hours action' USING ERRCODE = 'check_violation'; END IF;
    v_channels := CASE WHEN jsonb_typeof(s -> 'channels') = 'array' THEN s -> 'channels' ELSE '["in_app"]'::jsonb END;
    IF jsonb_array_length(v_channels) > 12 THEN RAISE EXCEPTION 'too many escalation channels' USING ERRCODE = 'check_violation'; END IF;
    FOR ch IN SELECT jsonb_array_elements_text(v_channels) LOOP
      IF ch !~ '^(in_app|email|sms|whatsapp|telegram|web_push|webhook|chat|custom_[a-z][a-z0-9_]{1,39})$' THEN RAISE EXCEPTION 'unknown escalation channel %', ch USING ERRCODE = 'check_violation'; END IF;
    END LOOP;
    v_role := nullif(btrim(s ->> 'to_role'), '');
    IF v_role IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.roles ro WHERE ro.is_active AND (lower(ro.code) = lower(v_role) OR lower(ro.name_en) = lower(v_role))) THEN RAISE EXCEPTION 'unknown role' USING ERRCODE = 'check_violation'; END IF;
      clean := clean || jsonb_build_array(jsonb_build_object('kind', v_kind, 'after_hours', v_h, 'to_role', v_role, 'max_steps', 1,
        'channels', v_channels, 'method', v_method, 'respect_quiet_hours', v_respect, 'quiet_hours_action', v_action));
    ELSE
      v_m := CASE WHEN s ? 'max_steps' THEN CASE WHEN (s ->> 'max_steps') ~ '^[0-9]$' THEN (s ->> 'max_steps')::integer ELSE 0 END ELSE 1 END;
      IF v_m NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'max_steps is 1 to 5' USING ERRCODE = 'check_violation'; END IF;
      clean := clean || jsonb_build_array(jsonb_build_object('kind', v_kind, 'after_hours', v_h, 'to_manager', true, 'max_steps', v_m,
        'channels', v_channels, 'method', v_method, 'respect_quiet_hours', v_respect, 'quiet_hours_action', v_action));
    END IF;
  END LOOP;
  UPDATE public.settings SET value = jsonb_build_object('version', (bef ->> 'version')::integer + 1, 'steps', clean), updated_at = now() WHERE key = 'notifications.escalation';
  PERFORM public.log_audit_write('notification_escalation_update', 'setting', 'notifications.escalation', bef, public.notif_escalation_get(), p_reason);
  RETURN public.notif_escalation_get();
END $$;

CREATE OR REPLACE FUNCTION notif_escalation_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; st jsonb; n integer := 0; v_i integer; v_h integer; v_m integer; v_kind text; v_role text;
  v_method text; v_respect boolean; v_action text; v_channels text[]; rec record;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.escalation';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'steps') <> 'array' THEN RETURN 0; END IF;
  FOR st IN SELECT x FROM jsonb_array_elements(cfg -> 'steps') x LOOP
    v_kind := st ->> 'kind';
    IF v_kind IS NULL OR v_kind IN ('escalation_notice', 'daily_digest', 'weekly_digest', 'approval_digest') THEN CONTINUE; END IF;
    v_h := CASE WHEN (st ->> 'after_hours') ~ '^[0-9]{1,3}$' THEN (st ->> 'after_hours')::integer END;
    IF v_h IS NULL OR v_h NOT BETWEEN 1 AND 720 THEN CONTINUE; END IF;
    v_role := nullif(st ->> 'to_role', '');
    v_m := CASE WHEN v_role IS NOT NULL THEN 1 WHEN (st ->> 'max_steps') ~ '^[0-9]$' THEN least((st ->> 'max_steps')::integer, 5) ELSE 1 END;
    v_method := coalesce(nullif(st ->> 'method', ''), 'in_app_only');
    v_respect := coalesce((st ->> 'respect_quiet_hours')::boolean, false);
    v_action := coalesce(nullif(st ->> 'quiet_hours_action', ''), 'defer');
    v_channels := ARRAY(SELECT jsonb_array_elements_text(coalesce(st -> 'channels', '["in_app"]'::jsonb)));
    FOR v_i IN 1..v_m LOOP
      FOR rec IN
        WITH ins AS (
          INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
          SELECT DISTINCT ON (r.user_id, x.id)
                 r.user_id, 'in_app', 'escalation_notice', 'Escalated: ' || x.title,
                 'This notice has not been read or acted on for more than ' || (v_h * v_i)::text || ' hours (step ' || v_i::text || '). You get it because of the escalation setting. Nothing was changed on the record.',
                 x.task_id, x.link, x.region_id, x.module_key
          FROM (
            SELECT n0.id, n0.user_id AS owner_id, n0.title, n0.task_id, n0.link, coalesce(w.region_id, n0.region_id) AS region_id, coalesce(w.module, n0.module_key) AS module_key
            FROM public.notifications n0
            LEFT JOIN LATERAL (SELECT wi.region_id, wi.module FROM public.notif_waiting_items() wi WHERE wi.link = n0.link LIMIT 1) w ON v_kind = 'approval_due'
            WHERE n0.kind = v_kind AND n0.read_at IS NULL AND (n0.snoozed_until IS NULL OR n0.snoozed_until <= p_now)
              AND n0.created_at <= p_now - (v_h * v_i) * interval '1 hour'
              AND (v_kind <> 'approval_due' OR EXISTS (SELECT 1 FROM public.notif_waiting_items() wi2 WHERE wi2.link = n0.link))
          ) x
          CROSS JOIN LATERAL (
            SELECT g.user_id FROM (
              SELECT mc.uid AS user_id FROM (
                WITH RECURSIVE up(uid, depth) AS (
                  SELECT u0.manager_id, 1 FROM public.users u0 WHERE u0.id = x.owner_id AND u0.manager_id IS NOT NULL
                  UNION ALL
                  SELECT u1.manager_id, up.depth + 1 FROM up JOIN public.users u1 ON u1.id = up.uid WHERE u1.manager_id IS NOT NULL AND up.depth < 5)
                SELECT uid FROM up WHERE depth = v_i) mc
              WHERE v_role IS NULL
              UNION
              SELECT a.user_id FROM public.roles ro
                JOIN public.user_role_assignments a ON a.role_id = ro.id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
              WHERE v_role IS NOT NULL AND ro.is_active AND (lower(ro.code) = lower(v_role) OR lower(ro.name_en) = lower(v_role))
            ) g
          ) r
          JOIN public.users u ON u.id = r.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND u.id <> x.owner_id
          WHERE (x.region_id IS NOT NULL OR x.module_key IS NOT NULL)
            AND EXISTS (
              SELECT 1 FROM public.user_role_assignments a
              WHERE a.user_id = r.user_id AND a.valid_from <= p_now AND (a.valid_to IS NULL OR a.valid_to > p_now)
                AND (x.region_id IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg WHERE rg.assignment_id = a.id AND rg.region_id = x.region_id))
                AND (x.module_key IS NULL OR a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules mo WHERE mo.assignment_id = a.id AND mo.module_key = x.module_key)))
            AND NOT (v_respect AND v_action = 'defer' AND NOT public.notif_kind_mandatory(v_kind) AND public.notif_user_quiet(r.user_id, p_now))
            AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = r.user_id AND nt.kind = 'escalation_notice' AND nt.title = 'Escalated: ' || x.title
                            AND nt.link IS NOT DISTINCT FROM x.link AND nt.task_id IS NOT DISTINCT FROM x.task_id)
          ORDER BY r.user_id, x.id
          RETURNING id, user_id
        )
        SELECT id, user_id FROM ins
      LOOP
        n := n + 1;
        IF v_method = 'in_app_and_channels'
           AND NOT (v_respect AND v_action = 'in_app_only' AND NOT public.notif_kind_mandatory(v_kind) AND public.notif_user_quiet(rec.user_id, p_now)) THEN
          PERFORM public.notif_enqueue_own_channels(rec.id, v_channels);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- The read door returns the personal digest schedule; the global opt-out accepts the four channels.
-- The read door, redefined whole (9651 body plus the personal digest schedule) so the shape never depends on a text patch.
CREATE OR REPLACE FUNCTION notif_my_prefs() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.notification_user_prefs%ROWTYPE; cfg jsonb := public.notif_personal_cfg(); cat jsonb; customs jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.notification_user_prefs x WHERE x.user_id = a;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', c.channel,
           'label_en', coalesce(nullif(c.definition ->> 'label_en', ''), c.channel),
           'label_ar', coalesce(nullif(c.definition ->> 'label_ar', ''), c.channel),
           'enabled', c.enabled) ORDER BY c.channel), '[]'::jsonb)
    INTO customs FROM public.outbound_channels c WHERE c.channel ~ '^custom_[a-z][a-z0-9_]{1,39}$';
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', t ->> 'code', 'label_en', t ->> 'label_en', 'label_ar', t ->> 'label_ar', 'kind', t ->> 'kind', 'category', t ->> 'category',
           'mandatory', coalesce((t ->> 'mandatory')::boolean, false), 'in_app', coalesce(p.types -> (t ->> 'code') ->> 'in_app', 'true')::boolean,
           'email', coalesce(p.types -> (t ->> 'code') ->> 'email', 'true')::boolean,
           'channels', jsonb_build_object(
             'in_app', coalesce(p.types -> (t ->> 'code') ->> 'in_app', 'true')::boolean,
             'email', coalesce(p.types -> (t ->> 'code') ->> 'email', 'true')::boolean,
             'sms', coalesce(p.types -> (t ->> 'code') ->> 'sms', 'true')::boolean,
             'whatsapp', coalesce(p.types -> (t ->> 'code') ->> 'whatsapp', 'true')::boolean,
             'telegram', coalesce(p.types -> (t ->> 'code') ->> 'telegram', 'true')::boolean,
             'web_push', coalesce(p.types -> (t ->> 'code') ->> 'web_push', 'true')::boolean,
             'webhook', coalesce(p.types -> (t ->> 'code') ->> 'webhook', 'true')::boolean,
             'chat', coalesce(p.types -> (t ->> 'code') ->> 'chat', 'true')::boolean)
             || coalesce((SELECT jsonb_object_agg(ck, coalesce((p.types -> (t ->> 'code') ->> ck)::boolean, true))
                            FROM (SELECT c.channel AS ck FROM public.outbound_channels c WHERE c.channel ~ '^custom_[a-z][a-z0-9_]{1,39}$'
                                  UNION SELECT k FROM jsonb_object_keys(coalesce(p.types -> (t ->> 'code'), '{}'::jsonb)) AS k
                                   WHERE k ~ '^custom_[a-z][a-z0-9_]{1,39}$') s), '{}'::jsonb))), '[]'::jsonb)
    INTO cat FROM jsonb_array_elements(public.notif_catalogue()) t
    WHERE NOT coalesce((t ->> 'system_admins_only')::boolean, false) OR public.app_user_is_system_admin(a);
  RETURN jsonb_build_object(
    'version', coalesce(p.version, 0), 'types', cat, 'custom_channels', customs,
    'dnd', jsonb_build_object('enabled', coalesce(p.dnd_enabled, false), 'start', coalesce(p.dnd_start, 1320), 'end', coalesce(p.dnd_end, 420),
            'days', to_jsonb(coalesce(p.dnd_days, ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[])), 'timezone', p.dnd_timezone,
            'effective_timezone', coalesce(p.dnd_timezone, public.notif_policy_view(public.notif_policy_raw()) ->> 'timezone', 'UTC')),
    'snooze_until', p.snooze_until, 'digest_hour', p.digest_hour, 'digest_weekday', p.digest_weekday, 'digest_frequency', coalesce(p.digest_frequency, 'default'),
    'channel_optout', to_jsonb(coalesce(p.channel_optout, '{}'::text[])),
    'recipient_channels', coalesce((SELECT jsonb_agg(c.channel ORDER BY c.channel) FROM public.outbound_channels c WHERE c.enabled AND c.to_recipient), '[]'::jsonb),
    'quiet_now', public.notif_user_quiet(a),
    'org', jsonb_build_object('allow_personal', cfg -> 'allow_personal', 'allow_dnd', cfg -> 'allow_dnd', 'dedupe_minutes', cfg -> 'dedupe_minutes'));
END $$;

DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.notif_my_channel_optout_set(text[])'::regprocedure);
  IF position('telegram' IN def) = 0 THEN
    n := 'ARRAY[''whatsapp'', ''sms'']::text[]';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_my_channel_optout_set: the channel list is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, 'ARRAY[''whatsapp'', ''sms'', ''telegram'', ''web_push'']::text[]');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_quiet_summary_get()', 'notif_quiet_summary_set(jsonb,integer,text)',
    'notif_my_digest_schedule_set(integer,integer)', 'notif_my_digest_schedule_get()', 'notif_digest_due_for(uuid,text,timestamptz)',
    'notif_enqueue_own_channels(uuid,text[])', 'notif_quiet_tick(timestamptz)',
    'notif_escalation_get()', 'notif_escalation_set(jsonb,integer,text)', 'notif_escalation_tick(timestamptz)',
    'notif_channel_failure_get()', 'notif_channel_failure_set(jsonb,integer,text)',
    'notif_my_prefs()', 'notif_my_channel_optout_set(text[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON settings, notifications, users, notification_user_prefs, outbound_channels,
    roles, user_role_assignments, user_role_assignment_regions, user_role_assignment_modules TO pmis_definer;
  GRANT INSERT ON notifications TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE ON outbound_deliveries TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_quiet_summary_get(), notif_quiet_summary_set(jsonb, integer, text),
      notif_my_digest_schedule_set(integer, integer), notif_my_digest_schedule_get(), notif_my_prefs(), notif_my_channel_optout_set(text[]),
      notif_escalation_get(), notif_escalation_set(jsonb, integer, text),
      notif_channel_failure_get(), notif_channel_failure_set(jsonb, integer, text),
      notif_quiet_tick(timestamptz) TO pmis_app;
  END IF;
END $$;

-- The in-app quiet summary also reaches the mail path, so 'quiet_summary' joins mail_kind_catalogue()
-- (the settings screen test requires every kind a migration writes to be in the catalogue).
-- Patched in place, idempotent, anchor checked. Additive; SAFE TO REPEAT.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''quiet_summary''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''quiet_summary''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;
