-- 9630_personal_channel_choices (contract 0.15.9630): the personal per-type choice covers every channel.
-- Mirror: db/sql/9630_personal_channel_choices.sql (kept byte-identical).
--
-- Until now a person could choose, per notification type, only the bell (in_app) and e-mail (0583);
-- whatsapp/sms had one whole-channel opt-out (4039) and the other channels had no personal choice.
-- This migration widens the same stored choice (notification_user_prefs.types, one jsonb object per
-- type code) to all eight channels of the matrix (in_app, email, sms, whatsapp, telegram, web_push,
-- webhook, chat) plus every admin-defined custom_* channel. No new table, no new setting, no
-- permission change: the administrator still chooses and activates channels in settings, the person
-- only chooses for themselves. Quiet hours, snooze and digest are unchanged.
--
-- Enforcement, where delivery is to the person: in_app/email keep the existing generic gate
-- (notifications_user_gate reads the channel key of the row); whatsapp/sms to the recipient are
-- checked at enqueue and again at claim; web_push is checked in push_due. Telegram, webhook, chat
-- and custom_* are organisation destinations (the admin matrix governs them), so a personal value
-- for them is stored and shown but never blocks an organisation destination; it applies unchanged
-- if such a channel is ever sent to the recipient. A mandatory type is never stored and always
-- passes, exactly as before. The whole-channel phone opt-out (4039) keeps working on top.
--
-- The claim door also returns to claiming recipient rows (destination_id IS NULL), which the 9627
-- claim lost when it joined destinations for the custom definition; the definition column stays.

-- One test every personal enforcement point shares: true unless the person turned this channel off
-- for every catalogue type of the kind (the same rule notifications_user_gate applies to a row).
CREATE OR REPLACE FUNCTION notif_personal_channel_on(p_user uuid, p_kind text, p_channel text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE types jsonb; p jsonb;
BEGIN
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN RETURN true; END IF;
  IF public.notif_kind_mandatory(p_kind) THEN RETURN true; END IF;
  SELECT x.types INTO p FROM public.notification_user_prefs x WHERE x.user_id = p_user;
  IF p IS NULL THEN RETURN true; END IF;
  SELECT jsonb_agg(t) INTO types FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = p_kind;
  IF types IS NULL THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM jsonb_array_elements(types) t
    WHERE coalesce((p -> (t ->> 'code') ->> p_channel)::boolean, true));
END $$;

-- The person's own door, widened: every type carries a channels object (all eight channels plus
-- the admin-defined ones, default on), custom_channels names the admin-defined columns, and the
-- digest (1007) and phone opt-out (4039) entries stay. in_app/email stay at the top of each type.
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
    'snooze_until', p.snooze_until, 'digest_frequency', coalesce(p.digest_frequency, 'default'),
    'channel_optout', to_jsonb(coalesce(p.channel_optout, '{}'::text[])),
    'recipient_channels', coalesce((SELECT jsonb_agg(c.channel ORDER BY c.channel) FROM public.outbound_channels c WHERE c.enabled AND c.to_recipient), '[]'::jsonb),
    'quiet_now', public.notif_user_quiet(a),
    'org', jsonb_build_object('allow_personal', cfg -> 'allow_personal', 'allow_dnd', cfg -> 'allow_dnd', 'dedupe_minutes', cfg -> 'dedupe_minutes'));
END $$;

-- The save door, widened: every channel key is kept (unknown keys and non-booleans are refused),
-- a mandatory type is never stored, and a type is stored only when some channel differs from the
-- default (on) -- in_app/email are always written with it, as before, so older readers keep working.
CREATE OR REPLACE FUNCTION notif_my_prefs_set(p_types jsonb, p_dnd jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.notification_user_prefs%ROWTYPE; clean jsonb := '{}'::jsonb; t jsonb; code text; ch text; one jsonb; ok boolean; s integer; e integer; days smallint[]; tz text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'personal notification settings are switched off by the administrator' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.notification_user_prefs (user_id) VALUES (a) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO cur FROM public.notification_user_prefs x WHERE x.user_id = a FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  IF p_types IS NOT NULL THEN
    IF jsonb_typeof(p_types) <> 'object' THEN RAISE EXCEPTION 'types must be an object' USING ERRCODE = 'check_violation'; END IF;
    FOR code IN SELECT jsonb_object_keys(p_types) LOOP
      SELECT x INTO t FROM jsonb_array_elements(public.notif_catalogue()) x WHERE x ->> 'code' = code;
      IF t IS NULL THEN RAISE EXCEPTION 'unknown notification type %', code USING ERRCODE = 'check_violation'; END IF;
      IF jsonb_typeof(p_types -> code) <> 'object' THEN RAISE EXCEPTION 'type % must be an object', code USING ERRCODE = 'check_violation'; END IF;
      FOR ch IN SELECT jsonb_object_keys(p_types -> code) LOOP
        IF ch NOT IN ('in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat')
           AND ch !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN
          RAISE EXCEPTION 'unknown channel %', ch USING ERRCODE = 'check_violation';
        END IF;
        IF jsonb_typeof(p_types -> code -> ch) <> 'boolean' THEN
          RAISE EXCEPTION 'channel % of type % must be true or false', ch, code USING ERRCODE = 'check_violation';
        END IF;
      END LOOP;
      IF NOT coalesce((t ->> 'mandatory')::boolean, false) THEN
        ok := EXISTS (SELECT 1 FROM jsonb_each(p_types -> code) e WHERE (e.value)::boolean IS FALSE);
        IF ok THEN
          one := jsonb_build_object(
            'in_app', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> 'in_app') = 'boolean' THEN (p_types -> code ->> 'in_app')::boolean END, true),
            'email', coalesce(CASE WHEN jsonb_typeof(p_types -> code -> 'email') = 'boolean' THEN (p_types -> code ->> 'email')::boolean END, true));
          FOR ch IN SELECT jsonb_object_keys(p_types -> code) LOOP
            IF ch NOT IN ('in_app', 'email') THEN one := one || jsonb_build_object(ch, (p_types -> code ->> ch)::boolean); END IF;
          END LOOP;
          clean := clean || jsonb_build_object(code, one);
        END IF;
      END IF;
    END LOOP;
    UPDATE public.notification_user_prefs SET types = clean WHERE user_id = a;
  END IF;
  IF p_dnd IS NOT NULL THEN
    IF jsonb_typeof(p_dnd) <> 'object' THEN RAISE EXCEPTION 'dnd must be an object' USING ERRCODE = 'check_violation'; END IF;
    s := CASE WHEN (p_dnd ->> 'start') ~ '^[0-9]{1,4}$' THEN (p_dnd ->> 'start')::integer ELSE cur.dnd_start END;
    e := CASE WHEN (p_dnd ->> 'end') ~ '^[0-9]{1,4}$' THEN (p_dnd ->> 'end')::integer ELSE cur.dnd_end END;
    IF s NOT BETWEEN 0 AND 1439 OR e NOT BETWEEN 0 AND 1439 THEN RAISE EXCEPTION 'the window must be inside one day' USING ERRCODE = 'check_violation'; END IF;
    IF jsonb_typeof(p_dnd -> 'days') = 'array' THEN
      SELECT coalesce(array_agg(DISTINCT d::smallint ORDER BY d::smallint), ARRAY[]::smallint[]) INTO days FROM jsonb_array_elements_text(p_dnd -> 'days') d WHERE d ~ '^[0-6]$';
    ELSE
      days := cur.dnd_days;
    END IF;
    tz := CASE WHEN p_dnd ? 'timezone' THEN nullif(p_dnd ->> 'timezone', '') ELSE cur.dnd_timezone END;
    IF tz IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_timezone_names n WHERE n.name = tz) THEN RAISE EXCEPTION 'unknown time zone' USING ERRCODE = 'check_violation'; END IF;
    UPDATE public.notification_user_prefs SET
      dnd_enabled = CASE WHEN jsonb_typeof(p_dnd -> 'enabled') = 'boolean' THEN (p_dnd ->> 'enabled')::boolean ELSE dnd_enabled END,
      dnd_start = s, dnd_end = e, dnd_days = days, dnd_timezone = tz
    WHERE user_id = a;
  END IF;
  UPDATE public.notification_user_prefs SET version = version + 1, updated_at = now() WHERE user_id = a;
  RETURN public.notif_my_prefs();
END $$;

-- WhatsApp/SMS to the recipient: the per-type choice joins the opt-out at enqueue (4039 body).
CREATE OR REPLACE FUNCTION outbound_on_notification_recipient() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ch text; pl jsonb; optout text[];
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF NEW.kind <> ALL (public.outbound_event_kinds()) THEN RETURN NEW; END IF;
  IF public.outbound_user_number(NEW.user_id) IS NULL THEN RETURN NEW; END IF;
  SELECT x.channel_optout INTO optout FROM public.notification_user_prefs x WHERE x.user_id = NEW.user_id;
  pl := jsonb_build_object('event', NEW.kind, 'title', left(NEW.title, 300), 'notification_id', NEW.id, 'task_id', NEW.task_id, 'link', NEW.link, 'at', NEW.created_at);
  FOR ch IN SELECT c.channel FROM public.outbound_channels c WHERE c.enabled AND c.to_recipient AND c.channel IN ('whatsapp', 'sms') LOOP
    IF optout IS NOT NULL AND ch = ANY (optout) THEN CONTINUE; END IF;
    IF NOT public.notif_personal_channel_on(NEW.user_id, NEW.kind, ch) THEN CONTINUE; END IF;
    INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, channel, recipient_id)
    VALUES (NULL, NEW.kind, NEW.id, pl, ch, NEW.user_id) ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NEW;
END $$;

-- The claim: destination rows and recipient rows, the custom definition (9627), and for recipient
-- rows the opt-out and the per-type choice checked again at send time.
DROP FUNCTION IF EXISTS outbound_claim_channels(integer);
CREATE FUNCTION outbound_claim_channels(p_limit integer)
RETURNS TABLE (id uuid, destination_id uuid, channel text, target text, payload jsonb, attempts integer, provider text, sender text, secret_enc text, templates jsonb, definition jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION '%: only the outbound_send job may call it', 'outbound_worker' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  UPDATE public.outbound_deliveries l SET held_since = coalesce(l.held_since, now())
   WHERE l.status = 'queued' AND l.channel IS NOT NULL AND l.next_attempt_at <= now() AND l.recipient_id IS NOT NULL
     AND NOT public.notif_kind_mandatory(l.event) AND public.notif_user_quiet(l.recipient_id);
  RETURN QUERY
  WITH due AS (
    SELECT l.id FROM public.outbound_deliveries l
      LEFT JOIN public.outbound_destinations d ON d.id = l.destination_id
      JOIN public.outbound_channels c ON c.channel = l.channel
     WHERE l.status = 'queued' AND l.channel IS NOT NULL AND l.next_attempt_at <= now() AND c.enabled
       AND ((d.id IS NOT NULL AND d.active AND d.archived_at IS NULL)
            OR (l.destination_id IS NULL AND c.to_recipient
                AND NOT (l.channel = ANY (coalesce((SELECT x.channel_optout FROM public.notification_user_prefs x WHERE x.user_id = l.recipient_id), '{}'::text[])))
                AND public.notif_personal_channel_on(l.recipient_id, l.event, l.channel)))
       AND (l.recipient_id IS NULL OR public.notif_kind_mandatory(l.event) OR NOT public.notif_user_quiet(l.recipient_id))
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, held_since = NULL, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_channels c
   WHERE l.id = due.id AND c.channel = l.channel
  RETURNING l.id, l.destination_id, l.channel,
    coalesce((SELECT d.target FROM public.outbound_destinations d WHERE d.id = l.destination_id), public.outbound_user_number(l.recipient_id), ''),
    l.payload, l.attempts, c.provider, c.sender, c.secret_enc, c.templates, c.definition;
END $$;

-- Web push: a browser is woken only for kinds the person left web_push on for (quiet rule of 0583
-- stays). Patched in place, idempotent, asserted.
DO $$
DECLARE def text; anchor text := 'AND (n.snoozed_until IS NULL OR n.snoozed_until <= now())';
BEGIN
  def := pg_get_functiondef('public.push_due(integer)'::regprocedure);
  IF position('notif_personal_channel_on' IN def) = 0 THEN
    IF (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 THEN
      RAISE EXCEPTION 'push_due: the snooze anchor is not there exactly once';
    END IF;
    EXECUTE replace(def, anchor, anchor || ' AND public.notif_personal_channel_on(s.user_id, n.kind, ''web_push'')');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_personal_channel_on(uuid,text,text)', 'notif_my_prefs()', 'notif_my_prefs_set(jsonb,jsonb,integer)',
    'outbound_on_notification_recipient()', 'outbound_claim_channels(integer)', 'push_due(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_my_prefs(), notif_my_prefs_set(jsonb, jsonb, integer),
      outbound_claim_channels(integer), push_due(integer) TO pmis_app;
  END IF;
END $$;
