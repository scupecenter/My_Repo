-- 9625_notification_personal_channels_digest (contract 0.15.9625): complete personal channel choices and
-- digest schedule on top of 0583/1007/3813/3814/3815. Mirror: db/sql/9625_...sql (kept byte-identical).
--
-- Per type, a person may now turn off sms, whatsapp, telegram and web_push as well as in_app and email
-- (mandatory types are never stored, as before). The global channel opt-out widens to the same four
-- channels. Enforcement is precise: notif_user_channel_off(user, kind, channel) is the one test (global
-- opt-out, or every catalogue type of the kind switched off for that channel); outbound_claim_channels
-- never claims a delivery the recipient switched off, and push_due never wakes a browser for a kind the
-- person switched web_push off for. Digest schedule: a personal digest hour and weekly weekday (NULL =
-- the organisation policy hour/day) govern the channel copy timing; the channel-digest admin setting gains
-- its own hour, weekday and channel list. Everything defaults to today's behaviour; nothing is activated.

ALTER TABLE notification_user_prefs ADD COLUMN IF NOT EXISTS digest_hour smallint CHECK (digest_hour BETWEEN 0 AND 23);
ALTER TABLE notification_user_prefs ADD COLUMN IF NOT EXISTS digest_weekday smallint CHECK (digest_weekday BETWEEN 0 AND 6);
ALTER TABLE notification_user_prefs DROP CONSTRAINT IF EXISTS notification_user_prefs_channel_optout_ck;
ALTER TABLE notification_user_prefs ADD CONSTRAINT notification_user_prefs_channel_optout_ck
  CHECK (channel_optout <@ ARRAY['whatsapp', 'sms', 'telegram', 'web_push']::text[]);

-- The one personal channel test. Mandatory kinds are never off; a kind with no catalogue type is governed
-- only by the global opt-out.
CREATE OR REPLACE FUNCTION notif_user_channel_off(p_user uuid, p_kind text, p_channel text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.notification_user_prefs%ROWTYPE; types jsonb;
BEGIN
  IF p_user IS NULL OR p_channel IS NULL THEN RETURN false; END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN RETURN false; END IF;
  IF public.notif_kind_mandatory(p_kind) AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = p_kind) THEN RETURN false; END IF;
  SELECT * INTO p FROM public.notification_user_prefs x WHERE x.user_id = p_user;
  IF p.user_id IS NULL THEN RETURN false; END IF;
  IF p_channel = ANY (coalesce(p.channel_optout, '{}'::text[])) THEN RETURN true; END IF;
  SELECT jsonb_agg(t) INTO types FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = p_kind;
  IF types IS NULL THEN RETURN false; END IF;
  RETURN NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(types) t
    WHERE coalesce((p.types -> (t ->> 'code') ->> p_channel)::boolean, true));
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

-- Is the channel copy of a digest due for this person now (personal hour/weekday, else the admin setting,
-- else the policy digest hour)? Daily: at/after the hour. Weekly: on the weekday, at/after the hour.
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

-- The channel-digest admin setting: hour, weekday and channel list join the two switches (defaults keep
-- today's behaviour: policy hour, Monday, whatsapp+sms own channels).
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
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('notifications.quiet_summary', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb, 'FINAL-T5 (c)', now()) ON CONFLICT (key) DO NOTHING;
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

-- Patch the stored doors in place (asserted, idempotent).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  -- per-type choices: the four extra channels are kept like in_app/email
  def := pg_get_functiondef('public.notif_my_prefs_set(jsonb,jsonb,integer)'::regprocedure);
  IF position('web_push' IN def) = 0 THEN
    n := E'        IF jsonb_typeof(p_types -> code -> ''email'') = ''boolean'' AND (p_types -> code ->> ''email'')::boolean IS FALSE THEN ok := true; END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_my_prefs_set: the email choice line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n || E'\n        IF EXISTS (SELECT 1 FROM unnest(ARRAY[''sms'', ''whatsapp'', ''telegram'', ''web_push'']) ch\n                    WHERE jsonb_typeof(p_types -> code -> ch) = ''boolean'' AND (p_types -> code ->> ch)::boolean IS FALSE) THEN ok := true; END IF;');
    n := E'            ''email'', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> ''email'') = ''boolean'' THEN (p_types -> code ->> ''email'')::boolean END, true)));\n';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_my_prefs_set: the clean build line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'            ''email'', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> ''email'') = ''boolean'' THEN (p_types -> code ->> ''email'')::boolean END, true),\n'
      || E'            ''sms'', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> ''sms'') = ''boolean'' THEN (p_types -> code ->> ''sms'')::boolean END, true),\n'
      || E'            ''whatsapp'', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> ''whatsapp'') = ''boolean'' THEN (p_types -> code ->> ''whatsapp'')::boolean END, true),\n'
      || E'            ''telegram'', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> ''telegram'') = ''boolean'' THEN (p_types -> code ->> ''telegram'')::boolean END, true),\n'
      || E'            ''web_push'', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> ''web_push'') = ''boolean'' THEN (p_types -> code ->> ''web_push'')::boolean END, true)));\n');
    EXECUTE def;
  END IF;
  -- the read door returns the four channels per type and the digest schedule
  def := pg_get_functiondef('public.notif_my_prefs()'::regprocedure);
  IF position('digest_hour' IN def) = 0 THEN
    n := E'''email'', coalesce(p.types -> (t ->> ''code'') ->> ''email'', ''true'')::boolean';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_my_prefs: the email entry is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n
      || E', ''sms'', coalesce(p.types -> (t ->> ''code'') ->> ''sms'', ''true'')::boolean'
      || E', ''whatsapp'', coalesce(p.types -> (t ->> ''code'') ->> ''whatsapp'', ''true'')::boolean'
      || E', ''telegram'', coalesce(p.types -> (t ->> ''code'') ->> ''telegram'', ''true'')::boolean'
      || E', ''web_push'', coalesce(p.types -> (t ->> ''code'') ->> ''web_push'', ''true'')::boolean');
    n := E'''snooze_until'', p.snooze_until,';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_my_prefs: the snooze entry is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n || E' ''digest_hour'', p.digest_hour, ''digest_weekday'', p.digest_weekday,');
    EXECUTE def;
  END IF;
  -- the global opt-out accepts the four channels
  def := pg_get_functiondef('public.notif_my_channel_optout_set(text[])'::regprocedure);
  IF position('telegram' IN def) = 0 THEN
    n := 'ARRAY[''whatsapp'', ''sms'']::text[]';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_my_channel_optout_set: the channel list is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, 'ARRAY[''whatsapp'', ''sms'', ''telegram'', ''web_push'']::text[]');
  END IF;
  -- the worker never claims a delivery the recipient switched off for that kind and channel
  def := pg_get_functiondef('public.outbound_claim_channels(integer)'::regprocedure);
  IF position('notif_user_channel_off' IN def) = 0 THEN
    n := 'AND (l.recipient_id IS NULL OR public.notif_kind_mandatory(l.event) OR NOT public.notif_user_quiet(l.recipient_id))';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'outbound_claim_channels: the quiet line is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, n || E'\n       AND (l.recipient_id IS NULL OR NOT public.notif_user_channel_off(l.recipient_id, l.event, l.channel))');
  END IF;
  -- web push never wakes a browser for a kind switched off for web_push
  def := pg_get_functiondef('public.push_due(integer)'::regprocedure);
  IF position('notif_user_channel_off' IN def) = 0 THEN
    n := 'AND (NOT public.notif_user_quiet(s.user_id) OR public.notif_kind_mandatory(n.kind))';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'push_due: the quiet line is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, n || ' AND NOT public.notif_user_channel_off(s.user_id, n.kind, ''web_push'')');
  END IF;
  -- the channel copy of a digest waits for the person's digest hour (and weekday for the weekly one)
  def := pg_get_functiondef('public.notif_quiet_tick(timestamptz)'::regprocedure);
  IF position('notif_digest_due_for' IN def) = 0 THEN
    n := E'WHERE x.kind IN (''daily_digest'', ''weekly_digest'') AND x.created_at >= p_now - interval ''36 hours''';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_quiet_tick: the digest line is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, n || E'\n                 AND public.notif_digest_due_for(x.user_id, CASE x.kind WHEN ''weekly_digest'' THEN ''weekly'' ELSE ''daily'' END, p_now)');
  END IF;
  -- the channel digest respects the admin channel list and the personal off test
  def := pg_get_functiondef('public.notif_enqueue_own_channels(uuid)'::regprocedure);
  IF position('notif_user_channel_off' IN def) = 0 THEN
    n := 'IF optout IS NOT NULL AND ch = ANY (optout) THEN CONTINUE; END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'notif_enqueue_own_channels: the opt-out line is there % times, expected 1', cnt; END IF;
    EXECUTE replace(def, n, n || E'\n    IF public.notif_user_channel_off(nt.user_id, nt.kind, ch) THEN CONTINUE; END IF;');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_user_channel_off(uuid,text,text)', 'notif_my_digest_schedule_set(integer,integer)',
    'notif_digest_due_for(uuid,text,timestamptz)', 'notif_quiet_summary_get()', 'notif_quiet_summary_set(jsonb,integer,text)',
    'notif_my_prefs()', 'notif_my_prefs_set(jsonb,jsonb,integer)', 'notif_my_channel_optout_set(text[])',
    'outbound_claim_channels(integer)', 'push_due(integer)', 'notif_enqueue_own_channels(uuid)', 'notif_quiet_tick(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_my_digest_schedule_set(integer, integer), notif_my_prefs(),
      notif_my_prefs_set(jsonb, jsonb, integer), notif_my_channel_optout_set(text[]),
      notif_quiet_summary_get(), notif_quiet_summary_set(jsonb, integer, text),
      outbound_claim_channels(integer), push_due(integer) TO pmis_app;
  END IF;
END $$;
