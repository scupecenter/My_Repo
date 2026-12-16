-- 4039_notification_to_recipient (N-063, contract 0.15.4039): "send to the recipient". Spec: docs/specs/n063-notification-delivery.md, section "Send to the recipient".
-- Mirror: db/sql/4039_notification_to_recipient.sql (kept byte-identical).
--
-- OFF after this migration. The number is the phone already on the user profile (users.phone); no new phone field. The admin switch is outbound_channels.to_recipient (whatsapp and sms
-- only, default false). Each person can opt out for themselves (notification_user_prefs.channel_optout). The number is read inside the claim door at send time; it is never written
-- to a payload, an audit row, a delivery list or an API answer. No permission, role or grant widens: the doors keep admin.settings (admin) and the caller's own row (person).

ALTER TABLE outbound_channels ADD COLUMN IF NOT EXISTS to_recipient boolean NOT NULL DEFAULT false;
ALTER TABLE outbound_channels DROP CONSTRAINT IF EXISTS outbound_channels_to_recipient_ck;
ALTER TABLE outbound_channels ADD CONSTRAINT outbound_channels_to_recipient_ck CHECK (NOT to_recipient OR channel IN ('whatsapp', 'sms'));

ALTER TABLE notification_user_prefs ADD COLUMN IF NOT EXISTS channel_optout text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE notification_user_prefs DROP CONSTRAINT IF EXISTS notification_user_prefs_channel_optout_ck;
ALTER TABLE notification_user_prefs ADD CONSTRAINT notification_user_prefs_channel_optout_ck CHECK (channel_optout <@ ARRAY['whatsapp', 'sms']::text[]);

-- A delivery to the recipient has no destination row: the person is the destination, the channel says how.
ALTER TABLE outbound_deliveries ALTER COLUMN destination_id DROP NOT NULL;
ALTER TABLE outbound_deliveries DROP CONSTRAINT IF EXISTS outbound_deliveries_recipient_ck;
ALTER TABLE outbound_deliveries ADD CONSTRAINT outbound_deliveries_recipient_ck CHECK (destination_id IS NOT NULL OR (channel IN ('whatsapp', 'sms') AND recipient_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS outbound_deliveries_recipient_uq ON outbound_deliveries (channel, notification_id) WHERE destination_id IS NULL;

-- The phone of a person in international form, or NULL when it has no valid one (spaces, dashes, dots, brackets removed; a leading 00 is a plus).
CREATE OR REPLACE FUNCTION outbound_user_number(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN n ~ '^\+[1-9][0-9]{6,14}$' THEN n END
    FROM (SELECT CASE WHEN left(p, 2) = '00' THEN '+' || substr(p, 3) ELSE p END AS n
            FROM (SELECT regexp_replace(coalesce(u.phone, ''), '[ ().-]', '', 'g') AS p FROM public.users u WHERE u.id = p_user AND u.status = 'active') x) y
$$;

-- The enqueue for the recipient: one delivery per notice and channel, only when the master switch is on, the channel is on with to_recipient on, the person has a valid number and
-- has not opted out. A separate trigger, so the destination path (0613, 4038) is untouched. The payload holds no number.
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
    INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, channel, recipient_id)
    VALUES (NULL, NEW.kind, NEW.id, pl, ch, NEW.user_id) ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS notifications_outbound_recipient ON notifications;
CREATE TRIGGER notifications_outbound_recipient AFTER INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION outbound_on_notification_recipient();

-- The claim door of 4038, now also for the recipient rows: the target is the number of the person (read here, returned to the API worker only), and the channel switch, to_recipient
-- and the opt-out are checked again at send time.
CREATE OR REPLACE FUNCTION outbound_claim_channels(p_limit integer)
RETURNS TABLE (id uuid, destination_id uuid, channel text, target text, payload jsonb, attempts integer, provider text, sender text, secret_enc text, templates jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Door rule: a worker door. Only the signed job 'outbound_send' (OutboundService.drainChannels signs it with jobContext) may call it.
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
                AND NOT (l.channel = ANY (coalesce((SELECT x.channel_optout FROM public.notification_user_prefs x WHERE x.user_id = l.recipient_id), '{}'::text[])))))
       AND (l.recipient_id IS NULL OR public.notif_kind_mandatory(l.event) OR NOT public.notif_user_quiet(l.recipient_id))
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, held_since = NULL, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_channels c
   WHERE l.id = due.id AND c.channel = l.channel
  RETURNING l.id, l.destination_id, l.channel,
    coalesce((SELECT d.target FROM public.outbound_destinations d WHERE d.id = l.destination_id), public.outbound_user_number(l.recipient_id), ''),
    l.payload, l.attempts, c.provider, c.sender, c.secret_enc, c.templates;
END $$;

-- The channels in Settings also show the switch.
DO $$
DECLARE def text; n text := E'''sender'', c.sender,';
BEGIN
  def := pg_get_functiondef('public.outbound_channels_json()'::regprocedure);
  IF position('to_recipient' IN def) = 0 THEN
    IF (length(def) - length(replace(def, n, ''))) / length(n) <> 1 THEN RAISE EXCEPTION 'outbound_channels_json: the sender entry is not there exactly once'; END IF;
    EXECUTE replace(def, n, n || E' ''to_recipient'', c.to_recipient,');
  END IF;
END $$;

-- The admin switch, one door (admin.settings, all regions, a reason, audited). Only whatsapp and sms have a number per person.
CREATE OR REPLACE FUNCTION admin_set_outbound_to_recipient(p_key text, p_value boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_key NOT IN ('whatsapp', 'sms') OR p_value IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/to_recipient', 'invalid', 'Only whatsapp and sms can send to the recipient.'))));
  END IF;
  IF p_value IS DISTINCT FROM cur.to_recipient THEN
    UPDATE public.outbound_channels SET to_recipient = p_value, version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE channel = p_key;
    PERFORM public.log_audit_write('outbound_channel_to_recipient', 'outbound_channel', p_key, jsonb_build_object('to_recipient', cur.to_recipient), jsonb_build_object('to_recipient', p_value), btrim(p_reason));
  END IF;
  RETURN public.outbound_channels_json();
END $$;

-- The person's own opt-out (their row only; the same switch-off by the administrator as the other personal doors).
CREATE OR REPLACE FUNCTION notif_my_channel_optout_set(p_optout text[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); clean text[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.notif_personal_cfg() ->> 'allow_personal')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'personal notification settings are switched off by the administrator' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_optout IS NULL THEN RETURN; END IF;
  IF NOT (p_optout <@ ARRAY['whatsapp', 'sms']::text[]) THEN RAISE EXCEPTION 'unknown channel' USING ERRCODE = 'check_violation'; END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}'::text[]) INTO clean FROM unnest(p_optout) x;
  INSERT INTO public.notification_user_prefs (user_id, channel_optout) VALUES (a, clean) ON CONFLICT (user_id) DO UPDATE SET channel_optout = EXCLUDED.channel_optout;
END $$;

-- notif_my_prefs() also returns the opt-out and whether any number-based channel is on for the organisation (so the page can show the choice only then).
DO $$
DECLARE def text; n text := E'''snooze_until'', p.snooze_until,';
BEGIN
  def := pg_get_functiondef('public.notif_my_prefs()'::regprocedure);
  IF position('channel_optout' IN def) = 0 THEN
    IF (length(def) - length(replace(def, n, ''))) / length(n) <> 1 THEN RAISE EXCEPTION 'notif_my_prefs: the snooze entry is not there exactly once'; END IF;
    EXECUTE replace(def, n, n || E' ''channel_optout'', to_jsonb(coalesce(p.channel_optout, ''{}''::text[])), ''recipient_channels'', coalesce((SELECT jsonb_agg(c.channel ORDER BY c.channel) FROM public.outbound_channels c WHERE c.enabled AND c.to_recipient), ''[]''::jsonb),');
  END IF;
END $$;

-- The delivery list: recipient rows have no destination, so it is a left join; the number is not shown.
CREATE OR REPLACE FUNCTION admin_outbound_deliveries(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(r ORDER BY r.created_at DESC) FROM (
    SELECT l.id, coalesce(d.label, 'Recipient') AS destination, coalesce(d.kind, l.channel) AS kind, l.event, l.status, l.attempts, l.last_status, l.last_error, l.created_at, l.sent_at,
           l.channel, l.provider_message_id, l.held_since
      FROM public.outbound_deliveries l LEFT JOIN public.outbound_destinations d ON d.id = l.destination_id
     ORDER BY l.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) r), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_user_number(uuid)', 'outbound_on_notification_recipient()', 'outbound_claim_channels(integer)', 'outbound_channels_json()',
    'admin_set_outbound_to_recipient(text,boolean,text)', 'notif_my_channel_optout_set(text[])', 'notif_my_prefs()', 'admin_outbound_deliveries(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON users TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT (to_recipient) ON outbound_channels TO pmis_app;  -- the new column is not the key
    GRANT EXECUTE ON FUNCTION outbound_claim_channels(integer), admin_set_outbound_to_recipient(text, boolean, text), notif_my_channel_optout_set(text[]), notif_my_prefs() TO pmis_app;
  END IF;
END $$;
