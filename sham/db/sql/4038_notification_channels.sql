-- 4038_notification_channels (N-063, contract 0.15.4038): the delivery foundation for WhatsApp, SMS and Telegram on the D8 outbound engine (0613, 0860). Spec: docs/specs/n063-notification-delivery.md.
-- Mirror: db/sql/4038_notification_channels.sql (kept byte-identical).
--
-- Everything is OFF after this migration: every channel starts disabled with no key, and a destination of a channel kind is not even queued while its channel is off, the master
-- switch (integrations.outbound_enabled) is off, or the disable_export lock is on. No permission, role or grant widens; the doors are admin.settings, all regions, with a reason.
--   Table:   outbound_channels (config, KEEP in a data reset): one row per channel with enabled, provider, sender, the encrypted key (write-only, never returned), templates, retry.
--   Columns: outbound_deliveries.channel, recipient_id (internal, never in a payload), provider_message_id, held_since.
--   Kinds:   outbound_destinations.kind also accepts whatsapp, sms, telegram, mock (the target is the recipient number or chat id).
--   Quiet:   a delivery for a person in quiet time (0583: snooze or do-not-disturb) waits unless the kind is mandatory; it goes out when quiet ends.
--   Doors:   admin_outbound_channels, admin_save_outbound_channel, admin_outbound_test, admin_outbound_requeue. Worker doors: outbound_claim_channels, outbound_mark_channel.

CREATE TABLE IF NOT EXISTS outbound_channels (
  channel text PRIMARY KEY CHECK (channel IN ('whatsapp', 'sms', 'telegram', 'mock') OR channel ~ '^custom_[a-z][a-z0-9_]{1,39}$'),
  enabled boolean NOT NULL DEFAULT false,
  provider text NOT NULL DEFAULT 'default' CHECK (provider IN ('default', 'custom')),
  definition jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(definition) = 'object'),
  sender text NOT NULL DEFAULT '' CHECK (char_length(sender) <= 100),
  secret_enc text,
  templates jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(templates) = 'object'),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 8),
  backoff_minutes integer[] NOT NULL DEFAULT '{1,5,30}' CHECK (cardinality(backoff_minutes) BETWEEN 1 AND 8),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK (NOT enabled OR channel = 'mock' OR secret_enc IS NOT NULL)
);
INSERT INTO outbound_channels (channel) VALUES ('whatsapp'), ('sms'), ('telegram'), ('mock') ON CONFLICT (channel) DO NOTHING;
REVOKE ALL ON outbound_channels FROM PUBLIC;

-- Row security forced, one definer-only policy (the standard of 9178): only the door-owner roles reach the rows; pmis_app sees and writes none (the doors read and write for it).
ALTER TABLE outbound_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbound_channels FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON outbound_channels;
CREATE POLICY rls_definer ON outbound_channels TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true);

ALTER TABLE outbound_deliveries ADD COLUMN IF NOT EXISTS channel text;
ALTER TABLE outbound_deliveries ADD COLUMN IF NOT EXISTS recipient_id uuid;
ALTER TABLE outbound_deliveries ADD COLUMN IF NOT EXISTS provider_message_id text;
ALTER TABLE outbound_deliveries ADD COLUMN IF NOT EXISTS held_since timestamptz;
CREATE INDEX IF NOT EXISTS outbound_deliveries_channel_idx ON outbound_deliveries (channel, status) WHERE channel IS NOT NULL;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.outbound_destinations'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind = ANY%' LOOP
    EXECUTE format('ALTER TABLE outbound_destinations DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_ck;
  ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_kind_ck CHECK (kind IN ('webhook', 'email', 'whatsapp', 'sms', 'telegram', 'mock'));
END $$;

-- The one gate of the new kinds: a delivery to a destination of a channel kind is not written while the channel is off (nothing is queued while off). It also stamps the channel
-- and the person the notice is for (the quiet time of that person decides). Webhook and email deliveries pass untouched.
CREATE OR REPLACE FUNCTION outbound_deliveries_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  SELECT d.kind INTO k FROM public.outbound_destinations d WHERE d.id = NEW.destination_id;
  IF k IN ('whatsapp', 'sms', 'telegram', 'mock') THEN
    IF NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = k AND c.enabled) THEN RETURN NULL; END IF;
    NEW.channel := k;
    IF NEW.recipient_id IS NULL THEN
      SELECT n.user_id INTO NEW.recipient_id FROM public.notifications n WHERE n.id = NEW.notification_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_outbound_deliveries_fill ON outbound_deliveries;
CREATE TRIGGER a_outbound_deliveries_fill BEFORE INSERT ON outbound_deliveries FOR EACH ROW EXECUTE FUNCTION outbound_deliveries_fill();

-- The worker door: claim due deliveries of the channel kinds (a lease of 2 minutes). Nothing while the master switch is off or the lock is on. A delivery whose person is in quiet
-- time (and whose kind is not mandatory) is left queued and marked held; it is claimed once quiet ends. The key is returned encrypted, for the API worker only.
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
      JOIN public.outbound_destinations d ON d.id = l.destination_id
      JOIN public.outbound_channels c ON c.channel = l.channel
     WHERE l.status = 'queued' AND l.channel IS NOT NULL AND l.next_attempt_at <= now() AND d.active AND d.archived_at IS NULL AND c.enabled
       AND (l.recipient_id IS NULL OR public.notif_kind_mandatory(l.event) OR NOT public.notif_user_quiet(l.recipient_id))
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, held_since = NULL, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_destinations d, public.outbound_channels c
   WHERE l.id = due.id AND d.id = l.destination_id AND c.channel = l.channel
  RETURNING l.id, l.destination_id, l.channel, d.target, l.payload, l.attempts, c.provider, c.sender, c.secret_enc, c.templates;
END $$;

-- Channel-failure feed to escalation (off by default): when a delivery ends dead, the failure is fed
-- to escalation instead of only sitting in the delivery log. Settings key
-- notifications.channel_failure {enabled, escalate_after_dead, notify_system_admins, automation_event}:
-- an automation engine_event {source: notifications, event: channel_failed} through
-- automation_emit_event (automation carrier, when installed) for enabled rules, and/or one
-- in-app escalation notice to the System Admins (kind alert_rule, deduped per channel per day).
-- Channel, delivery id and error only, never the recipient or the message. A failing feed never
-- fails the worker mark.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('notifications.channel_failure',
        '{"enabled":false,"escalate_after_dead":1,"notify_system_admins":true,"automation_event":true}'::jsonb,
        'Feed dead channel deliveries to escalation (off by default).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION outbound_channel_failure_escalate(p_id uuid, p_channel text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; dead_n integer; rcpts uuid[]; result jsonb; dedupe text;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.channel_failure';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'off');
  END IF;
  SELECT count(*) INTO dead_n FROM public.outbound_deliveries
   WHERE channel = p_channel AND status = 'dead' AND created_at > now() - interval '24 hours';
  IF dead_n < greatest(coalesce((cfg ->> 'escalate_after_dead')::integer, 1), 1) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'below_threshold', 'dead_24h', dead_n);
  END IF;
  BEGIN
    IF coalesce((cfg ->> 'automation_event')::boolean, true)
       AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      dedupe := 'channel_failed:' || p_id::text;
      EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)' INTO result
        USING 'notifications', 'channel_failed',
              jsonb_build_object('channel', p_channel, 'delivery_id', p_id, 'dead_24h', dead_n,
                                 'error', left(coalesce(p_error, ''), 200), 'occurrence_key', dedupe),
              dedupe;
    END IF;
    IF coalesce((cfg ->> 'notify_system_admins')::boolean, true)
       AND to_regprocedure('public.notify_admin_ids()') IS NOT NULL THEN
      SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
      IF rcpts IS NOT NULL THEN
        PERFORM public.notify_emit(rcpts, 'alert_rule',
          'Notification channel delivery failed: ' || p_channel,
          dead_n::text || ' dead deliver' || CASE WHEN dead_n = 1 THEN 'y' ELSE 'ies' END
            || ' on channel ' || p_channel || ' in the last 24 hours. Last error: '
            || left(coalesce(p_error, 'unknown'), 200),
          '/admin/settings/alerts/outbound', NULL, NULL, 'notifications', 'title_window', interval '1 day');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('status', 'error', 'detail', left(SQLERRM, 200));
  END;
  RETURN jsonb_build_object('status', 'escalated', 'channel', p_channel, 'dead_24h', dead_n, 'automation', result);
END $$;

-- The result of one attempt. ok: sent with the provider message id. Not ok and not retryable (a wrong key or number): dead at once. Otherwise the next attempt follows the
-- backoff of the channel, and the delivery is dead when its attempts are used.
CREATE OR REPLACE FUNCTION outbound_mark_channel(p_id uuid, p_ok boolean, p_retry boolean, p_provider_id text, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a integer; ch text; m integer; bo integer[];
BEGIN
  -- Door rule: a worker door. Only the signed job 'outbound_send' (OutboundService.drainChannels signs it with jobContext) may call it.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION '%: only the outbound_send job may call it', 'outbound_worker' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT l.attempts, l.channel INTO a, ch FROM public.outbound_deliveries l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT c.max_attempts, c.backoff_minutes INTO m, bo FROM public.outbound_channels c WHERE c.channel = ch;
  m := coalesce(m, 3);
  IF p_ok THEN
    UPDATE public.outbound_deliveries SET status = 'sent', sent_at = now(), last_status = p_http, last_error = NULL, provider_message_id = left(p_provider_id, 200) WHERE id = p_id;
  ELSIF NOT coalesce(p_retry, false) OR a >= m THEN
    UPDATE public.outbound_deliveries SET status = 'dead', last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
    PERFORM public.outbound_channel_failure_escalate(p_id, ch, p_error);
  ELSE
    UPDATE public.outbound_deliveries SET last_status = p_http, last_error = left(p_error, 300),
      next_attempt_at = now() + make_interval(mins => coalesce(bo[least(a, cardinality(bo))], 5)) WHERE id = p_id;
  END IF;
END $$;

-- Settings: the channels with their counts (no key, only has_key).
CREATE OR REPLACE FUNCTION outbound_channels_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'master_enabled', coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'integrations.outbound_enabled'), 'false') = 'true',
    'locked', public.security_lock_active('disable_export'),
    'channels', coalesce((SELECT jsonb_agg(jsonb_build_object('channel', c.channel, 'enabled', c.enabled, 'provider', c.provider, 'sender', c.sender,
        'has_key', c.secret_enc IS NOT NULL, 'definition', c.definition, 'templates', c.templates, 'max_attempts', c.max_attempts, 'backoff_minutes', to_jsonb(c.backoff_minutes),
        'version', c.version, 'updated_at', c.updated_at,
        'queued', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = 'queued' AND l.held_since IS NULL),
        'held', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = 'queued' AND l.held_since IS NOT NULL),
        'sent_24h', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = 'sent' AND l.sent_at > now() - interval '24 hours'),
        'dead_24h', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = 'dead' AND l.created_at > now() - interval '24 hours'),
        'last_error', (SELECT left(l.last_error, 200) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.last_error IS NOT NULL ORDER BY l.created_at DESC LIMIT 1))
        ORDER BY array_position(ARRAY['whatsapp', 'sms', 'telegram', 'mock'], c.channel) NULLS LAST, c.channel) FROM public.outbound_channels c), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION admin_outbound_channels() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.outbound_channels_json();
END $$;

-- p_secret_enc NULL keeps the stored key; p_clear_key removes it (and the channel must then be off). The key never appears in the audit row.
CREATE OR REPLACE FUNCTION admin_save_outbound_channel(p_key text, p_enabled boolean, p_provider text, p_sender text, p_secret_enc text, p_clear_key boolean,
  p_templates jsonb, p_max_attempts integer, p_backoff integer[], p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_channels; errs jsonb := '[]'::jsonb; snd text := btrim(coalesce(p_sender, '')); haskey boolean; t record; before jsonb; tpl jsonb := coalesce(p_templates, '{}'::jsonb);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF coalesce(p_provider, 'default') <> 'default' AND NOT (p_key LIKE 'custom\_%' AND p_provider = 'custom') THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'default (custom for an admin-defined channel).'); END IF;
  IF p_key = 'whatsapp' AND snd <> '' AND snd !~ '^[0-9]{5,30}$' THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'The sender id of the account (digits).'); END IF;
  IF p_key = 'sms' AND snd <> '' AND snd !~ '^(\+[1-9][0-9]{6,14}|[A-Za-z0-9 ]{3,11})$' THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'A number in international form or a sender name of 3 to 11 letters and digits.'); END IF;
  IF p_key IN ('telegram', 'mock') AND char_length(snd) > 100 THEN errs := errs || public.reg_err_item('/sender', 'invalid', 'At most 100 characters.'); END IF;
  IF jsonb_typeof(tpl) <> 'object' THEN
    errs := errs || public.reg_err_item('/templates', 'invalid', 'An object of texts.');
  ELSE
    FOR t IN SELECT key AS k, value AS v FROM jsonb_each(tpl) LOOP
      IF t.k <> 'default' AND t.k <> ALL (public.outbound_event_kinds()) THEN errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'default or a notification kind.'); CONTINUE; END IF;
      IF jsonb_typeof(t.v) <> 'string' OR char_length(t.v #>> '{}') NOT BETWEEN 1 AND 500
         OR regexp_replace(t.v #>> '{}', '\{(title|event|link|at)\}', '', 'g') ~ '[{}]' THEN
        errs := errs || public.reg_err_item('/templates/' || t.k, 'invalid', 'A text of 1 to 500 characters; only {title}, {event}, {link} and {at} may be used.');
      END IF;
    END LOOP;
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 8 THEN errs := errs || public.reg_err_item('/max_attempts', 'out_of_range', '1 to 8.'); END IF;
  IF p_backoff IS NULL OR cardinality(p_backoff) NOT BETWEEN 1 AND 8 OR EXISTS (SELECT 1 FROM unnest(p_backoff) b WHERE b NOT BETWEEN 1 AND 1440) THEN
    errs := errs || public.reg_err_item('/backoff_minutes', 'out_of_range', '1 to 8 values of 1 to 1440 minutes.');
  END IF;
  haskey := CASE WHEN coalesce(p_clear_key, false) THEN false ELSE (p_secret_enc IS NOT NULL OR cur.secret_enc IS NOT NULL) END;
  IF coalesce(p_enabled, false) AND p_key <> 'mock' AND NOT haskey THEN errs := errs || public.reg_err_item('/secret', 'required', 'Enter the key of the provider before turning the channel on.'); END IF;
  IF coalesce(p_enabled, false) AND p_key IN ('whatsapp', 'sms') AND snd = '' THEN errs := errs || public.reg_err_item('/sender', 'required', 'Enter the sender before turning the channel on.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := jsonb_build_object('enabled', cur.enabled, 'sender', cur.sender, 'templates', cur.templates, 'max_attempts', cur.max_attempts, 'backoff_minutes', to_jsonb(cur.backoff_minutes), 'has_key', cur.secret_enc IS NOT NULL);
  UPDATE public.outbound_channels SET enabled = p_enabled, provider = coalesce(p_provider, 'default'), sender = snd, templates = tpl, max_attempts = p_max_attempts, backoff_minutes = p_backoff,
    secret_enc = CASE WHEN coalesce(p_clear_key, false) THEN NULL ELSE coalesce(p_secret_enc, secret_enc) END, version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE channel = p_key;
  PERFORM public.log_audit_write('outbound_channel_save', 'outbound_channel', p_key, before,
    jsonb_build_object('enabled', p_enabled, 'sender', snd, 'templates', tpl, 'max_attempts', p_max_attempts, 'backoff_minutes', to_jsonb(p_backoff), 'has_key', haskey, 'key_changed', p_secret_enc IS NOT NULL OR coalesce(p_clear_key, false)),
    btrim(p_reason));
  RETURN public.outbound_channels_json();
END $$;


-- Admin-defined channel (add-ability): a new program/provider is added entirely from settings, no coding.
-- The definition (labels, https endpoint, auth kind, sender, payload/message templates, events, attempts/backoff)
-- is stored in definition; the secret is sealed in secret_enc (write-only). The channel is created OFF; the admin
-- test-sends through the generic adapter and only then turns it on with admin_save_outbound_channel.
CREATE OR REPLACE FUNCTION admin_add_custom_channel(p_definition jsonb, p_secret_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text := p_definition ->> 'key'; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_definition) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/definition', 'invalid', 'An object.')))); END IF;
  IF k IS NULL OR k !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN errs := errs || public.reg_err_item('/key', 'invalid', 'custom_ followed by a lower-case slug.'); END IF;
  IF coalesce(p_definition ->> 'label_en', '') = '' OR coalesce(p_definition ->> 'label_ar', '') = '' THEN errs := errs || public.reg_err_item('/label', 'required', 'Arabic and English labels.'); END IF;
  IF coalesce(p_definition ->> 'endpoint', '') !~ '^https://[^@[:space:]]+$' OR char_length(coalesce(p_definition ->> 'endpoint', '')) > 500 THEN errs := errs || public.reg_err_item('/endpoint', 'invalid', 'An https URL of at most 500 characters, with no credentials in it.'); END IF;
  IF coalesce(p_definition ->> 'auth', '') NOT IN ('none', 'bearer', 'basic', 'api_key_header', 'hmac_sha256') THEN errs := errs || public.reg_err_item('/auth', 'invalid', 'none, bearer, basic, api_key_header or hmac_sha256.'); END IF;
  IF coalesce(p_definition ->> 'auth', '') <> 'none' AND p_secret_enc IS NULL THEN errs := errs || public.reg_err_item('/secret', 'required', 'Enter the key of the provider.'); END IF;
  IF EXISTS (SELECT 1 FROM public.outbound_channels WHERE channel = k) THEN errs := errs || public.reg_err_item('/key', 'conflict', 'A channel with this key already exists.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.outbound_channels (channel, enabled, provider, definition, sender, secret_enc, templates, max_attempts, backoff_minutes, updated_by)
  VALUES (k, false, 'custom', p_definition - 'secret', left(coalesce(p_definition ->> 'sender', ''), 100), p_secret_enc,
    CASE WHEN jsonb_typeof(p_definition -> 'templates') = 'object' THEN p_definition -> 'templates' ELSE '{}'::jsonb END,
    CASE WHEN (p_definition ->> 'max_attempts') ~ '^[1-8]$' THEN (p_definition ->> 'max_attempts')::integer ELSE 3 END,
    '{1,5,30}'::integer[], public.app_actor());
  PERFORM public.log_audit_write('outbound_channel_add', 'outbound_channel', k, NULL,
    jsonb_build_object('enabled', false, 'provider', 'custom', 'has_key', p_secret_enc IS NOT NULL), btrim(p_reason));
  RETURN public.outbound_channels_json();
END $$;

-- One test message through the real queue and adapter path, to a destination of a channel kind. It refuses while the channel or the master switch is off.
CREATE OR REPLACE FUNCTION admin_outbound_test(p_destination uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.outbound_destinations; did uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO d FROM public.outbound_destinations WHERE id = p_destination;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF d.kind NOT IN ('whatsapp', 'sms', 'telegram', 'mock') OR NOT d.active OR d.archived_at IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/destination', 'invalid', 'An active destination of a messenger channel.'))));
  END IF;
  IF NOT public.outbound_enabled_now() OR NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = d.kind AND c.enabled) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/channel', 'off', 'Turn on the master switch and the channel first.'))));
  END IF;
  INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
  VALUES (d.id, 'test', gen_random_uuid(), jsonb_build_object('event', 'test', 'title', 'Test message', 'at', clock_timestamp()))
  RETURNING id INTO did;
  PERFORM public.log_audit_write('outbound_test', 'outbound_destination', d.id::text, NULL, jsonb_build_object('delivery_id', did, 'channel', d.kind), btrim(p_reason));
  RETURN jsonb_build_object('delivery_id', did);
END $$;

-- A dead delivery goes back to the queue by one admin action (never automatically).
CREATE OR REPLACE FUNCTION admin_outbound_requeue(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_deliveries;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'dead' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.outbound_deliveries SET status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL, last_status = NULL, held_since = NULL WHERE id = p_id;
  PERFORM public.log_audit_write('outbound_requeue', 'outbound_delivery', p_id::text, jsonb_build_object('status', 'dead'), jsonb_build_object('status', 'queued'), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'queued');
END $$;

-- The delivery list also shows the channel, the provider message id and whether quiet time holds it.
CREATE OR REPLACE FUNCTION admin_outbound_deliveries(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(r ORDER BY r.created_at DESC) FROM (
    SELECT l.id, d.label AS destination, d.kind, l.event, l.status, l.attempts, l.last_status, l.last_error, l.created_at, l.sent_at, l.channel, l.provider_message_id, l.held_since
      FROM public.outbound_deliveries l JOIN public.outbound_destinations d ON d.id = l.destination_id
     ORDER BY l.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) r), '[]'::jsonb);
END $$;

-- The destination door also accepts the channel kinds (patched in place from the stored text, asserted, idempotent): the target is a number in international form for
-- whatsapp and sms, a chat id or @name for telegram, any label for the mock. No secret is kept on a destination of these kinds (the key lives on the channel).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'::regprocedure);
  IF position('telegram' IN def) = 0 THEN
    n := E'p_kind NOT IN (\'webhook\', \'email\') THEN errs := errs || public.reg_err_item(\'/kind\', \'invalid\', \'webhook or email.\');';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_outbound_destination: the kind line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'p_kind NOT IN (\'webhook\', \'email\', \'whatsapp\', \'sms\', \'telegram\', \'mock\') THEN errs := errs || public.reg_err_item(\'/kind\', \'invalid\', \'webhook, email, whatsapp, sms, telegram or mock.\');');
    n := E'A valid email address.\'); END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_outbound_destination: the email line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n || E'\n  IF p_kind IN (\'whatsapp\', \'sms\') AND tgt !~ \'^\\+[1-9][0-9]{6,14}$\' THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'A number in international form, for example +218910000000.\'); END IF;'
      || E'\n  IF p_kind = \'telegram\' AND tgt !~ \'^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$\' THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'A chat id or an @name.\'); END IF;'
      || E'\n  IF p_kind = \'mock\' AND char_length(tgt) NOT BETWEEN 5 AND 100 THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'5 to 100 characters.\'); END IF;');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_deliveries_fill()', 'outbound_claim_channels(integer)', 'outbound_mark_channel(uuid,boolean,boolean,text,integer,text)', 'outbound_channel_failure_escalate(uuid,text,text)', 'outbound_channels_json()',
    'admin_outbound_channels()', 'admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)', 'admin_outbound_test(uuid,text)',
    'admin_outbound_requeue(uuid,text)', 'admin_outbound_deliveries(integer)', 'admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON outbound_channels TO pmis_definer;
  GRANT SELECT ON notifications TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['outbound_claim_channels(integer)', 'outbound_mark_channel(uuid,boolean,boolean,text,integer,text)', 'outbound_channels_json()', 'admin_outbound_channels()',
      'admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)', 'admin_outbound_test(uuid,text)', 'admin_outbound_requeue(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    -- Dual-role revoke (sham_app holds the blanket grant directly; pmis_app is its alias): revoke from
    -- whichever of the two roles exist at this point in the migration order.
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON outbound_channels FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    EXECUTE format('REVOKE SELECT ON outbound_channels FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    GRANT SELECT (channel, enabled, provider, definition, sender, templates, max_attempts, backoff_minutes, version, updated_at, updated_by) ON outbound_channels TO pmis_app;  -- every column but secret_enc: the encrypted key is read only by outbound_claim_channels (owner pmis_definer)
  END IF;
END $$;

-- Data reset: the channels are configuration (KEEP). data_reset_plan() is an accumulating function: patched in place, idempotently.
GRANT SELECT, UPDATE ON outbound_channels TO pmis_reset_owner;
DO $$
DECLARE def text; n text := '''outbound_destinations'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('outbound_channels' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the outbound_destinations entry was not found'; END IF;
    EXECUTE replace(def, n, n || '''outbound_channels'', ');
  END IF;
END $$;
