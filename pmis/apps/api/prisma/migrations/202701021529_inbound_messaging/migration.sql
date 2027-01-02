-- 202701021529_inbound_messaging: package 45 in carrier #3887.
-- Two-way inbound WhatsApp/Telegram/SMS + a real SMPP bind client: replies,
-- commands (ACK/DONE/STATUS/APPROVE/REJECT) and delivery statuses, signature
-- verification in the API before any write, idempotency by provider message
-- id, commands applied to the local ticket/permit register record.
-- Activation-only: settings notifications.inbound OFF by default; channel
-- secrets are sealed in the one integration vault (intfw_connections row
-- inbound_messaging, 9991; write-only, never in settings, never returned,
-- zero env); enabling requires a
-- successful Test Connection whose fingerprint matches the current config.
-- No parallel register and no second outbox: inbound_messages is the local
-- inbound entity (FK to register_records), events go to the one
-- automation_event_outbox when it exists in this carrier lineage.
-- Mirror: db/sql/202701021529_inbound_messaging.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('notifications.inbound',
   '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_tls":false,"smpp_system_id":null,"whatsapp_phone_number_id":null,"allow_inbound_decisions":false,"ref_fields":["ref","code","number","ticket_ref","permit_ref"],"sender_map":[],"last_test":null}'::jsonb,
   'Inbound messaging (999764, package 45): WhatsApp/Telegram/SMS replies, commands, statuses + SMPP bind. Sealed secrets, off by default.', now())
ON CONFLICT (key) DO NOTHING;

-- Scrub any legacy plaintext secret keys a pre-sealed value may hold: fail
-- closed, the admin re-enters them through the write-only secret door.
UPDATE public.settings
   SET value = value - 'whatsapp_app_secret' - 'whatsapp_verify_token' - 'whatsapp_access_token'
                     - 'telegram_secret_token' - 'telegram_bot_token' - 'sms_secret' - 'smpp_password',
       updated_at = now()
 WHERE key = 'notifications.inbound'
   AND value ?| ARRAY['whatsapp_app_secret','whatsapp_verify_token','whatsapp_access_token',
                      'telegram_secret_token','telegram_bot_token','sms_secret','smpp_password'];

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('notifications.inbound', 'notifications', 'object',
       '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_tls":false,"smpp_system_id":null,"whatsapp_phone_number_id":null,"allow_inbound_decisions":false,"ref_fields":["ref","code","number","ticket_ref","permit_ref"],"sender_map":[],"last_test":null}'::jsonb,
       'inbound_config_save_with_secrets', '/settings/security/integrations',
       'Inbound messaging (999764): enable switch, SMPP host/port/TLS/system id, WhatsApp phone number id, sender mapping; channel secrets sealed in the integration vault write-only, enabling requires a fingerprint-matched Test Connection.',
       'inbound messaging (999764)', now(), ARRAY['global'],
       '{"required_keys":["enabled","smpp_host","smpp_port","smpp_tls","smpp_system_id","whatsapp_phone_number_id","allow_inbound_decisions","ref_fields","sender_map","last_test"]}'::jsonb,
       '{"control":"json","section":"notifications/inbound","label_en":"Inbound WhatsApp/Telegram/SMS/SMPP","label_ar":"الوارد WhatsApp وTelegram وSMS وSMPP","order":766}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/security/integrations","en":"Inbound messaging settings","ar":"إعدادات الرسائل الواردة"},{"surface":"mobile","route":"/approvals","en":"Inbound ACK/APPROVE applied on the same register record the mobile inbox and approvals read","ar":"تطبيق ACK/APPROVE الوارد على سجل السجل نفسه الذي يقرأه صندوق واعتمادات الموبايل"},{"surface":"report","route":"/reports/center","en":"Report Center register reports read the records inbound commands applied on","ar":"تقارير مركز التقارير تقرأ السجلات التي طبقت عليها الأوامر الواردة"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
      default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
      description = EXCLUDED.description, source = EXCLUDED.source, scopes = EXCLUDED.scopes,
      validation = EXCLUDED.validation, editor = EXCLUDED.editor, audit_policy = EXCLUDED.audit_policy,
      consumers = EXCLUDED.consumers, updated_at = now();
  END IF;
END $$;

-- No separate secrets table: the channel secrets live in the one
-- integration vault (public.intfw_connections, migration 9991) as a single
-- vault envelope on the inbound_messaging connection row. A pre-vault
-- inbound_secrets table from an earlier carrier build is dropped, never
-- carried over: its envelopes cannot be rewrapped in SQL, so the admin
-- re-enters the secrets through the write-only door (fail closed).
DROP TABLE IF EXISTS public.inbound_secrets;
DROP FUNCTION IF EXISTS public.inbound_secret_set(text, text, text);
DROP FUNCTION IF EXISTS public.inbound_config_save_with_secrets(jsonb, jsonb, text);

-- The local inbound entity: every verified message, deduplicated by
-- (channel, provider_message_id), linked by FK to the ticket/permit
-- register record it names, with its apply outcome and DLQ state.
CREATE TABLE IF NOT EXISTS public.inbound_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('whatsapp','telegram','sms','smpp')),
  provider_message_id text NOT NULL CHECK (char_length(provider_message_id) BETWEEN 1 AND 255),
  sender text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  command text NOT NULL DEFAULT 'reply' CHECK (command IN ('ack','done','status','approve','reject','reply')),
  ref text,
  register_record_id uuid REFERENCES public.register_records(id) ON DELETE SET NULL,
  register_key text,
  mapped_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  apply_state text NOT NULL DEFAULT 'recorded'
    CHECK (apply_state IN ('recorded','applied','refused','unmatched','duplicate','dlq')),
  apply_detail text,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  UNIQUE (channel, provider_message_id)
);
CREATE INDEX IF NOT EXISTS inbound_messages_created ON public.inbound_messages (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS inbound_messages_record ON public.inbound_messages (register_record_id) WHERE register_record_id IS NOT NULL;
ALTER TABLE public.inbound_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_messages FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.inbound_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.inbound';
  RETURN coalesce(v, '{"enabled":false}'::jsonb)
       - 'whatsapp_app_secret' - 'whatsapp_verify_token' - 'whatsapp_access_token'
       - 'telegram_secret_token' - 'telegram_bot_token' - 'sms_secret' - 'smpp_password';
END $$;

-- The one config write door: admin.settings, reason, audited without any
-- secret. Secret keys in the value are refused, never stored.
CREATE OR REPLACE FUNCTION public.inbound_config_save(p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; clean jsonb; dup int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/value', 'invalid', 'An object of inbound settings.')));
  END IF;
  clean := p_value - 'whatsapp_app_secret' - 'whatsapp_verify_token' - 'whatsapp_access_token'
                   - 'telegram_secret_token' - 'telegram_bot_token' - 'sms_secret' - 'smpp_password';
  SELECT value INTO before FROM public.settings WHERE key = 'notifications.inbound';
  -- last_test is written only by inbound_test_result_save; a config save
  -- can neither forge nor erase it, and enabling needs a stored ok test
  -- (the API additionally binds that test to the exact fingerprint).
  clean := jsonb_set(clean, '{last_test}', coalesce(before -> 'last_test', 'null'::jsonb), true);
  IF coalesce((clean ->> 'enabled')::boolean, false)
     AND coalesce((before -> 'last_test' ->> 'ok')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/enabled', 'invalid',
        'Enabling inbound messaging requires a successful Test Connection first.')));
  END IF;
  SELECT count(*) INTO dup FROM (
    SELECT m ->> 'channel' AS ch, m ->> 'from' AS fr
      FROM jsonb_array_elements(coalesce(clean -> 'sender_map', '[]'::jsonb)) m
     GROUP BY 1, 2 HAVING count(*) > 1) d;
  IF dup > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/sender_map', 'invalid',
        'sender_map maps one sender more than once; conflicting mappings are refused.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('notifications.inbound', clean, 'Inbound messaging (999764, package 45).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('inbound_config_update', 'setting', 'notifications.inbound', before, clean, btrim(p_reason));
  RETURN clean;
END $$;

-- Write-only vault door: the API seals the whole secret map into one
-- integration-vault envelope (9991, connection key inbound_messaging as
-- authenticated data); this stores it on that connection row, creating the
-- row on first save. A null envelope with p_clear removes the secret;
-- a null envelope without p_clear keeps the stored envelope untouched.
-- Audited by presence only, never by value.
CREATE OR REPLACE FUNCTION public.inbound_vault_secret_set(
  p_envelope text, p_key_id text, p_clear boolean, p_enabled boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_envelope IS NOT NULL AND (p_envelope NOT LIKE 'v2:%' OR char_length(p_envelope) > 8192) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/secrets', 'invalid', 'A vault envelope (v2) for the inbound secret map.')));
  END IF;
  SELECT * INTO cur FROM public.intfw_connections WHERE key = 'inbound_messaging' FOR UPDATE;
  IF coalesce(p_enabled, false)
     AND coalesce(p_envelope, CASE WHEN coalesce(p_clear, false) THEN NULL ELSE cur.secret_enc END) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/enabled', 'invalid',
        'Enabling inbound messaging requires a sealed secret in the vault.')));
  END IF;
  INSERT INTO public.intfw_connections (key, provider, display_name, enabled, auth_type, config,
      secret_enc, secret_key_id, secret_rotated_at, created_by, updated_by)
  VALUES ('inbound_messaging', 'inbound-messaging', 'Inbound WhatsApp / Telegram / SMS / SMPP',
      coalesce(p_enabled, false), 'webhook',
      '{"direction":"inbound","conflict_policy":"manual"}'::jsonb,
      CASE WHEN coalesce(p_clear, false) THEN NULL ELSE p_envelope END,
      CASE WHEN coalesce(p_clear, false) THEN NULL ELSE p_key_id END,
      CASE WHEN p_envelope IS NOT NULL THEN now() END, public.app_actor(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET
    provider = EXCLUDED.provider, display_name = EXCLUDED.display_name,
    enabled = CASE WHEN coalesce(p_clear, false) THEN false ELSE EXCLUDED.enabled END,
    auth_type = EXCLUDED.auth_type,
    secret_enc = CASE WHEN coalesce(p_clear, false) THEN NULL
                      WHEN p_envelope IS NOT NULL THEN p_envelope
                      ELSE public.intfw_connections.secret_enc END,
    secret_key_id = CASE WHEN coalesce(p_clear, false) THEN NULL
                         WHEN p_envelope IS NOT NULL THEN p_key_id
                         ELSE public.intfw_connections.secret_key_id END,
    secret_rotated_at = CASE WHEN p_envelope IS NOT NULL THEN now()
                             ELSE public.intfw_connections.secret_rotated_at END,
    updated_by = public.app_actor();
  PERFORM public.log_audit_write('inbound_secret_update', 'intfw_connection', 'inbound_messaging', NULL,
    jsonb_build_object('present',
      coalesce(p_envelope, CASE WHEN coalesce(p_clear, false) THEN NULL ELSE cur.secret_enc END) IS NOT NULL),
    btrim(p_reason));
  RETURN jsonb_build_object('key', 'inbound_messaging', 'present',
    coalesce(p_envelope, CASE WHEN coalesce(p_clear, false) THEN NULL ELSE cur.secret_enc END) IS NOT NULL);
END $$;

-- Atomic Settings save: config and the vault envelope land together or not
-- at all (one transaction, the caller's). The API seals and checks the
-- enabling fingerprint before calling; this door repeats admin/reason and
-- the config door's own guards through inbound_config_save.
CREATE OR REPLACE FUNCTION public.inbound_config_save_with_secrets(
  p_value jsonb, p_envelope text, p_key_id text, p_clear boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE saved jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  saved := public.inbound_config_save(p_value, p_reason);
  PERFORM public.inbound_vault_secret_set(p_envelope, p_key_id, p_clear,
    coalesce((saved ->> 'enabled')::boolean, false), p_reason);
  RETURN saved;
END $$;

-- The only writer of last_test: a real Test Connection result, stored with
-- the fingerprint of the exact config + sealed-secret set it proved.
CREATE OR REPLACE FUNCTION public.inbound_test_result_save(p_fingerprint text, p_ok boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/fingerprint', 'invalid', 'A SHA-256 test fingerprint.')));
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'notifications.inbound';
  nxt := jsonb_set(coalesce(cur, '{"enabled":false}'::jsonb), '{last_test}',
    jsonb_build_object('fingerprint', p_fingerprint, 'ok', coalesce(p_ok, false),
                       'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), true);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('notifications.inbound', nxt, 'Inbound messaging (999764, package 45).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('inbound_test_connection', 'setting', 'notifications.inbound', NULL,
    jsonb_build_object('ok', coalesce(p_ok, false), 'fingerprint', p_fingerprint),
    'inbound test connection');
  RETURN nxt;
END $$;

-- Runtime read for the API process only: the vault envelope, never
-- plaintext. The API unseals in memory to verify signatures and bind SMPP.
CREATE OR REPLACE FUNCTION public.inbound_secrets_runtime() RETURNS TABLE (name text, secret_enc text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY SELECT c.key, c.secret_enc FROM public.intfw_connections c
   WHERE c.key = 'inbound_messaging' AND c.secret_enc IS NOT NULL;
END $$;

-- Full delete: the vault envelope cleared and the config back to OFF.
CREATE OR REPLACE FUNCTION public.inbound_wipe(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.intfw_connections
     SET secret_enc = NULL, secret_key_id = NULL, enabled = false,
         updated_by = public.app_actor()
   WHERE key = 'inbound_messaging' AND secret_enc IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('notifications.inbound',
    '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_tls":false,"smpp_system_id":null,"whatsapp_phone_number_id":null,"allow_inbound_decisions":false,"ref_fields":["ref","code","number","ticket_ref","permit_ref"],"sender_map":[],"last_test":null}'::jsonb,
    'Inbound messaging (999764, package 45).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('inbound_wipe', 'setting', 'notifications.inbound', NULL,
    jsonb_build_object('secrets_deleted', n, 'enabled', false), btrim(p_reason));
  RETURN jsonb_build_object('key', 'notifications.inbound', 'wiped', true, 'enabled', false, 'secrets_deleted', n);
END $$;

-- Record one verified inbound message and apply what can be applied here:
-- dedupe by (channel, provider id); resolve the named ticket/permit
-- register record by its reference fields; map the sender to a user from
-- Settings sender_map; ACK/DONE/STATUS apply on the matched record (audit
-- + outbox) for a mapped sender only. APPROVE/REJECT return
-- needs_decision so the API runs the real reg_transition_record door as
-- the mapped user (matrix, levels and step-up stay the register's own).
CREATE OR REPLACE FUNCTION public.inbound_message_record(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id text := nullif(p ->> 'provider_message_id', '');
  v_channel text := nullif(p ->> 'channel', '');
  v_command text := coalesce(nullif(p ->> 'command', ''), 'reply');
  v_ref text := nullif(upper(btrim(coalesce(p ->> 'ref', ''))), '');
  v_sender text := coalesce(p ->> 'from', '');
  cfg jsonb := public.inbound_config_get();
  v_fields text[];
  v_user uuid;
  rec public.register_records%ROWTYPE;
  msg public.inbound_messages%ROWTYPE;
  v_state text := 'recorded';
  v_detail text := NULL;
BEGIN
  IF v_id IS NULL OR v_channel NOT IN ('whatsapp','telegram','sms','smpp') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'provider_message_id and a known channel are required');
  END IF;
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'notifications.inbound is off in Settings.');
  END IF;
  -- Only an active, non-break-glass mapped user may drive a command; a
  -- conflicting duplicate mapping resolves to nobody, never to LIMIT 1.
  SELECT CASE WHEN count(DISTINCT m ->> 'user_id') = 1
              THEN (min(m ->> 'user_id'))::uuid END INTO v_user
    FROM jsonb_array_elements(coalesce(cfg -> 'sender_map', '[]'::jsonb)) m
    JOIN public.users u ON u.id::text = lower(m ->> 'user_id')
     AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
   WHERE m ->> 'channel' = v_channel AND m ->> 'from' = v_sender
     AND (m ->> 'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  -- Field mapping: the configured register data fields (custom fields
  -- included, Settings ref_fields) may carry the ticket/permit ref.
  SELECT coalesce(array_agg(DISTINCT f), ARRAY['ref','code','number','ticket_ref','permit_ref'])
    INTO v_fields
    FROM jsonb_array_elements_text(coalesce(cfg -> 'ref_fields',
      '["ref","code","number","ticket_ref","permit_ref"]'::jsonb)) f
   WHERE f ~ '^[a-z][a-z0-9_]{0,63}$';
  IF v_ref IS NOT NULL THEN
    -- The same ref on two different logical records is ambiguous and is
    -- refused below, never silently applied to the first match.
    SELECT r.* INTO rec
      FROM public.register_records r
     WHERE r.state <> 'voided'
       AND EXISTS (SELECT 1 FROM unnest(v_fields) fld
                    WHERE upper(coalesce(r.data ->> fld, '')) = v_ref)
     ORDER BY (r.state IN ('in_review','in_approval')) DESC, r.is_current DESC,
              r.version_no DESC, r.updated_at DESC
     LIMIT 1;
    IF rec.id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.register_records r2
       WHERE r2.entity_id <> rec.entity_id AND r2.state <> 'voided'
         AND EXISTS (SELECT 1 FROM unnest(v_fields) fld
                      WHERE upper(coalesce(r2.data ->> fld, '')) = v_ref)) THEN
      v_state := 'refused';
      v_detail := 'reference is ambiguous: more than one ticket/permit/register record carries it';
      rec := NULL;
    END IF;
  END IF;
  IF v_state = 'refused' AND v_detail LIKE 'reference is ambiguous%' THEN
    NULL; -- ambiguous reference: recorded, never applied
  ELSIF v_command IN ('ack','done','status') THEN
    IF rec.id IS NULL THEN v_state := 'unmatched'; v_detail := 'no local ticket/permit/register record carries this reference';
    ELSIF v_user IS NULL THEN v_state := 'refused'; v_detail := 'sender is not mapped to a user in Settings sender_map';
    ELSE v_state := 'applied'; v_detail := v_command || ' applied by mapped sender';
    END IF;
  ELSIF v_command IN ('approve','reject') THEN
    IF rec.id IS NULL THEN v_state := 'unmatched'; v_detail := 'no local ticket/permit/register record carries this reference';
    ELSIF v_user IS NULL THEN v_state := 'refused'; v_detail := 'sender is not mapped to a user in Settings sender_map';
    ELSIF coalesce((cfg ->> 'allow_inbound_decisions')::boolean, false) IS NOT TRUE THEN
      v_state := 'refused'; v_detail := 'inbound decisions are off in Settings (allow_inbound_decisions)';
    ELSE v_state := 'recorded'; v_detail := 'needs_decision';
    END IF;
  END IF;
  INSERT INTO public.inbound_messages
    (channel, provider_message_id, sender, body, command, ref, register_record_id, register_key,
     mapped_user_id, apply_state, apply_detail, applied_at)
  VALUES (v_channel, v_id, v_sender, left(coalesce(p ->> 'text', ''), 1000), v_command, v_ref,
          rec.id, rec.register_key, v_user, v_state, v_detail,
          CASE WHEN v_state = 'applied' THEN now() END)
  ON CONFLICT (channel, provider_message_id) DO NOTHING
  RETURNING * INTO msg;
  IF msg.id IS NULL THEN
    SELECT * INTO msg FROM public.inbound_messages
     WHERE channel = v_channel AND provider_message_id = v_id;
    -- Provider redelivery is the retry: a decision that was recorded or
    -- refused (attempts < 3, the DLQ bound) is re-offered with the record's
    -- fresh version/state; an applied or DLQ message stays a duplicate.
    IF msg.command IN ('approve','reject')
       AND msg.apply_state IN ('recorded','refused') AND msg.attempts < 3
       AND coalesce((cfg ->> 'allow_inbound_decisions')::boolean, false)
       AND msg.register_record_id IS NOT NULL AND msg.mapped_user_id IS NOT NULL THEN
      SELECT r.* INTO rec FROM public.register_records r WHERE r.id = msg.register_record_id;
      RETURN jsonb_build_object('ok', true, 'duplicate', true, 'retry', true, 'id', msg.id,
        'command', msg.command, 'ref', msg.ref, 'apply_state', msg.apply_state,
        'register_record_id', rec.id, 'register_key', rec.register_key,
        'record_version', rec.version, 'record_state', rec.state,
        'mapped_user_id', msg.mapped_user_id, 'needs_decision', rec.id IS NOT NULL);
    END IF;
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', msg.id,
      'command', msg.command, 'ref', msg.ref, 'apply_state', msg.apply_state);
  END IF;
  -- The one automation_event_outbox, through its one emit door (dedupe,
  -- retry and DLQ stay the outbox's own). No parallel queue, no direct row.
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('notifications', 'inbound_' || v_command,
      jsonb_build_object('inbound_message_id', msg.id, 'channel', v_channel,
        'command', v_command, 'ref', v_ref, 'record_id', rec.id, 'register_record_id', rec.id,
        'register_key', rec.register_key, 'apply_state', v_state),
      'inbound:' || msg.id::text);
  END IF;
  PERFORM public.log_audit_write('inbound_message_' || v_state, 'inbound_message', msg.id::text, NULL,
    jsonb_build_object('channel', v_channel, 'command', v_command, 'ref', v_ref,
      'register_record_id', rec.id, 'register_key', rec.register_key,
      'mapped_user_id', v_user, 'apply_state', v_state, 'detail', v_detail),
    'inbound message recorded (idempotent by provider id)');
  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'id', msg.id,
    'command', v_command, 'ref', v_ref, 'apply_state', v_state, 'detail', v_detail,
    'register_record_id', rec.id, 'register_key', rec.register_key,
    'record_version', rec.version, 'record_state', rec.state, 'mapped_user_id', v_user,
    'needs_decision', v_state = 'recorded' AND v_detail = 'needs_decision');
END $$;

-- The API reports the decision outcome: applied, or refused with the
-- register door's reason; repeated failures land in the DLQ after 3 tries.
CREATE OR REPLACE FUNCTION public.inbound_apply_result(p_id uuid, p_ok boolean, p_detail text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE msg public.inbound_messages%ROWTYPE;
BEGIN
  -- Idempotent outcome: an applied message is never re-attempted or moved.
  IF EXISTS (SELECT 1 FROM public.inbound_messages
              WHERE id = p_id AND apply_state IN ('applied','dlq')) THEN
    SELECT * INTO msg FROM public.inbound_messages WHERE id = p_id;
    RETURN jsonb_build_object('ok', true, 'id', msg.id, 'apply_state', msg.apply_state,
      'attempts', msg.attempts, 'duplicate', true);
  END IF;
  UPDATE public.inbound_messages
     SET attempts = attempts + 1,
         apply_state = CASE WHEN p_ok THEN 'applied'
                            WHEN attempts + 1 >= 3 THEN 'dlq' ELSE 'refused' END,
         apply_detail = left(coalesce(p_detail, ''), 500),
         applied_at = CASE WHEN p_ok THEN now() ELSE applied_at END
   WHERE id = p_id
  RETURNING * INTO msg;
  IF msg.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no such inbound message'); END IF;
  PERFORM public.log_audit_write('inbound_message_' || msg.apply_state, 'inbound_message',
    msg.id::text, NULL,
    jsonb_build_object('command', msg.command, 'ref', msg.ref, 'attempts', msg.attempts,
      'apply_state', msg.apply_state, 'detail', msg.apply_detail),
    'inbound decision outcome');
  RETURN jsonb_build_object('ok', true, 'id', msg.id, 'apply_state', msg.apply_state, 'attempts', msg.attempts);
END $$;

-- Admin list with cursor pagination (newest first); no secret ever appears.
CREATE OR REPLACE FUNCTION public.inbound_messages_list(p_limit int, p_before timestamptz, p_before_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT jsonb_agg(row_to_json(m)::jsonb ORDER BY m.created_at DESC, m.id DESC) FROM (
    SELECT id, channel, provider_message_id, sender, command, ref, register_record_id,
           register_key, mapped_user_id, apply_state, apply_detail, attempts, created_at, applied_at
      FROM public.inbound_messages
     WHERE p_before IS NULL OR (created_at, id) < (p_before, p_before_id)
     ORDER BY created_at DESC, id DESC
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) m), '[]'::jsonb);
END $$;


-- DB-level guards (triggers): the settings row can never carry a plaintext
-- secret key or flip enabled on without a stored successful Test
-- Connection, even through a door other than inbound_config_save; a
-- recorded inbound message keeps its identity, its attempt count never
-- goes backwards, and a terminal applied/dlq outcome never moves (the FK
-- ON DELETE SET NULL updates still pass: they touch other columns).
CREATE OR REPLACE FUNCTION public.inbound_settings_guard_fn() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.key <> 'notifications.inbound' THEN RETURN NEW; END IF;
  IF NEW.value ?| ARRAY['whatsapp_app_secret','whatsapp_verify_token','whatsapp_access_token',
                        'telegram_secret_token','telegram_bot_token','sms_secret','smpp_password'] THEN
    RAISE EXCEPTION 'inbound secrets are sealed in the integration vault, never in settings';
  END IF;
  IF coalesce((NEW.value ->> 'enabled')::boolean, false)
     AND (TG_OP = 'INSERT' OR coalesce((OLD.value ->> 'enabled')::boolean, false) IS NOT TRUE)
     AND coalesce((NEW.value -> 'last_test' ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'enabling inbound messaging requires a successful Test Connection first';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS inbound_settings_guard ON public.settings;
CREATE TRIGGER inbound_settings_guard
  BEFORE INSERT OR UPDATE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.inbound_settings_guard_fn();

CREATE OR REPLACE FUNCTION public.inbound_messages_guard_fn() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.channel <> OLD.channel OR NEW.provider_message_id <> OLD.provider_message_id
     OR NEW.sender <> OLD.sender OR NEW.body <> OLD.body OR NEW.command <> OLD.command
     OR NEW.ref IS DISTINCT FROM OLD.ref OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a recorded inbound message identity is immutable';
  END IF;
  IF NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'inbound message attempts never go backwards';
  END IF;
  IF OLD.apply_state IN ('applied','dlq')
     AND (NEW.apply_state <> OLD.apply_state OR NEW.attempts <> OLD.attempts
          OR NEW.applied_at IS DISTINCT FROM OLD.applied_at) THEN
    RAISE EXCEPTION 'a terminal inbound outcome (applied/dlq) never moves';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS inbound_messages_guard ON public.inbound_messages;
CREATE TRIGGER inbound_messages_guard
  BEFORE UPDATE ON public.inbound_messages
  FOR EACH ROW EXECUTE FUNCTION public.inbound_messages_guard_fn();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.inbound_config_get()', 'public.inbound_config_save(jsonb,text)',
    'public.inbound_vault_secret_set(text,text,boolean,boolean,text)',
    'public.inbound_secrets_runtime()',
    'public.inbound_config_save_with_secrets(jsonb,text,text,boolean,text)',
    'public.inbound_test_result_save(text,boolean)',
    'public.inbound_wipe(text)', 'public.inbound_message_record(jsonb)',
    'public.inbound_apply_result(uuid,boolean,text)',
    'public.inbound_settings_guard_fn()', 'public.inbound_messages_guard_fn()',
    'public.inbound_messages_list(int,timestamptz,uuid)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.inbound_messages FROM sham_app, sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER TABLE public.inbound_messages OWNER TO sham_definer';
  END IF;
END $$;

-- Data-reset classification: inbound_messages is delivery history (KEEP,
-- docs/ops/data-reset.md); plan patched in place (9991 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''inbound_messages''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found'; END IF;
    def := replace(def, '''region_aliases''',
      '''region_aliases'', ''inbound_messages''');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.inbound_messages TO pmis_reset_owner;
