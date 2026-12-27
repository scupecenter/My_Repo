-- 999764_inbound_messaging: package 45 in carrier #3887.
-- Two-way inbound WhatsApp/Telegram/SMS + a real SMPP bind client: replies,
-- commands (ACK/DONE/STATUS/APPROVE/REJECT) and delivery statuses, signature
-- verification in the API before any write, idempotency by provider message
-- id, commands applied to the local ticket/permit register record.
-- Activation-only: settings notifications.inbound OFF by default; channel
-- secrets are sealed AES-256-GCM envelopes in inbound_secrets (write-only,
-- never in settings, never returned, zero env); enabling requires a
-- successful Test Connection whose fingerprint matches the current config.
-- No parallel register and no second outbox: inbound_messages is the local
-- inbound entity (FK to register_records), events go to the one
-- automation_event_outbox when it exists in this carrier lineage.
-- Mirror: db/sql/999764_inbound_messaging.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('notifications.inbound',
   '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_system_id":null,"whatsapp_phone_number_id":null,"allow_inbound_decisions":false,"sender_map":[],"last_test":null}'::jsonb,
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
      ('notifications.inbound', 'registers', 'object',
       '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_system_id":null,"whatsapp_phone_number_id":null,"allow_inbound_decisions":false,"sender_map":[],"last_test":null}'::jsonb,
       'inbound_config_save', '/settings/alerts/outbound',
       'Inbound messaging (999764): enable switch, SMPP host/port/system id, WhatsApp phone number id, sender mapping; channel secrets sealed write-only, enabling requires a fingerprint-matched Test Connection.',
       'inbound messaging (999764)', now(), ARRAY['global'],
       '{"required_keys":["enabled","smpp_host","smpp_port","smpp_system_id"]}'::jsonb,
       '{"control":"json","section":"registers/notifications-inbound","label_en":"Inbound WhatsApp/Telegram/SMS/SMPP","label_ar":"الوارد WhatsApp وTelegram وSMS وSMPP","order":766}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/alerts/outbound","en":"Outbound settings","ar":"إعدادات الصادر"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET owner_door = EXCLUDED.owner_door, description = EXCLUDED.description,
      validation = EXCLUDED.validation, editor = EXCLUDED.editor, updated_at = now();
  END IF;
END $$;

-- Sealed secrets: one envelope per name, AES-256-GCM sealed by the API with
-- AAD inbound:<name>. No policy grants a row to the app role; the definer
-- doors below are the only way in or out, and no door returns plaintext.
CREATE TABLE IF NOT EXISTS public.inbound_secrets (
  name text PRIMARY KEY CHECK (name IN ('whatsapp_app_secret','whatsapp_verify_token','whatsapp_access_token',
                                        'telegram_secret_token','telegram_bot_token','sms_secret','smpp_password')),
  secret_enc text NOT NULL CHECK (secret_enc LIKE 'v1:%' AND char_length(secret_enc) BETWEEN 24 AND 4096),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.inbound_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_secrets FORCE ROW LEVEL SECURITY;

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
  mapped_user_id uuid,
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
DECLARE before jsonb; clean jsonb;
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
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('notifications.inbound', clean, 'Inbound messaging (999764, package 45).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('inbound_config_update', 'setting', 'notifications.inbound', before, clean, btrim(p_reason));
  RETURN clean;
END $$;

-- Write-only sealed secret door: the API seals, this stores the envelope.
-- A null envelope clears the secret. Audited by name only.
CREATE OR REPLACE FUNCTION public.inbound_secret_set(p_name text, p_envelope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_envelope IS NULL THEN
    DELETE FROM public.inbound_secrets WHERE name = p_name;
  ELSE
    INSERT INTO public.inbound_secrets (name, secret_enc, updated_by, updated_at)
    VALUES (p_name, p_envelope, public.app_actor(), now())
    ON CONFLICT (name) DO UPDATE SET secret_enc = EXCLUDED.secret_enc,
      updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  PERFORM public.log_audit_write('inbound_secret_update', 'inbound_secret', p_name, NULL,
    jsonb_build_object('name', p_name, 'present', p_envelope IS NOT NULL), btrim(p_reason));
  RETURN jsonb_build_object('name', p_name, 'present', p_envelope IS NOT NULL);
END $$;

-- Runtime read for the API process only: envelopes, never plaintext. The
-- API unseals in memory to verify signatures and bind SMPP.
CREATE OR REPLACE FUNCTION public.inbound_secrets_runtime() RETURNS TABLE (name text, secret_enc text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY SELECT s.name, s.secret_enc FROM public.inbound_secrets s;
END $$;

-- Full delete: every sealed secret and the config, back to OFF.
CREATE OR REPLACE FUNCTION public.inbound_wipe(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.inbound_secrets;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('notifications.inbound',
    '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_system_id":null,"whatsapp_phone_number_id":null,"allow_inbound_decisions":false,"sender_map":[],"last_test":null}'::jsonb,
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
  SELECT (m ->> 'user_id')::uuid INTO v_user
    FROM jsonb_array_elements(coalesce(cfg -> 'sender_map', '[]'::jsonb)) m
   WHERE m ->> 'channel' = v_channel AND m ->> 'from' = v_sender
     AND (m ->> 'user_id') ~ '^[0-9a-fA-F-]{36}$'
   LIMIT 1;
  IF v_ref IS NOT NULL THEN
    SELECT r.* INTO rec
      FROM public.register_records r
     WHERE r.state <> 'voided'
       AND upper(coalesce(r.data ->> 'ref', r.data ->> 'code', r.data ->> 'number',
                          r.data ->> 'ticket_ref', r.data ->> 'permit_ref', '')) = v_ref
     ORDER BY (r.register_key = 'permits_hse' AND v_command IN ('approve','reject')) DESC,
              (r.state IN ('in_review','in_approval')) DESC, r.is_current DESC, r.updated_at DESC
     LIMIT 1;
  END IF;
  IF v_command IN ('ack','done','status') THEN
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
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', msg.id,
      'command', msg.command, 'ref', msg.ref, 'apply_state', msg.apply_state);
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('inbound:' || v_channel || ':' || v_id, 'notifications',
            'notifications.inbound.' || v_command,
            'inbound_message', coalesce(rec.id::text, v_ref, v_id))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('inbound_message_' || v_state, 'inbound_message', msg.id::text,
    jsonb_build_object('channel', v_channel, 'command', v_command, 'ref', v_ref,
      'register_record_id', rec.id, 'register_key', rec.register_key,
      'mapped_user_id', v_user, 'apply_state', v_state, 'detail', v_detail),
    'inbound message recorded (idempotent by provider id)')
  ON CONFLICT DO NOTHING;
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
  UPDATE public.inbound_messages
     SET attempts = attempts + 1,
         apply_state = CASE WHEN p_ok THEN 'applied'
                            WHEN attempts + 1 >= 3 THEN 'dlq' ELSE 'refused' END,
         apply_detail = left(coalesce(p_detail, ''), 500),
         applied_at = CASE WHEN p_ok THEN now() ELSE applied_at END
   WHERE id = p_id
  RETURNING * INTO msg;
  IF msg.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'no such inbound message'); END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('inbound_message_' || msg.apply_state, 'inbound_message', msg.id::text,
    jsonb_build_object('command', msg.command, 'ref', msg.ref, 'attempts', msg.attempts,
      'apply_state', msg.apply_state, 'detail', msg.apply_detail),
    'inbound decision outcome')
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'id', msg.id, 'apply_state', msg.apply_state, 'attempts', msg.attempts);
END $$;

-- Admin list with cursor pagination (newest first); no secret ever appears.
CREATE OR REPLACE FUNCTION public.inbound_messages_list(p_limit int, p_before timestamptz, p_before_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(row_to_json(m)::jsonb ORDER BY m.created_at DESC, m.id DESC) FROM (
    SELECT id, channel, provider_message_id, sender, command, ref, register_record_id,
           register_key, mapped_user_id, apply_state, apply_detail, attempts, created_at, applied_at
      FROM public.inbound_messages
     WHERE p_before IS NULL OR (created_at, id) < (p_before, p_before_id)
     ORDER BY created_at DESC, id DESC
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) m), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.inbound_config_get()', 'public.inbound_config_save(jsonb,text)',
    'public.inbound_secret_set(text,text,text)', 'public.inbound_secrets_runtime()',
    'public.inbound_wipe(text)', 'public.inbound_message_record(jsonb)',
    'public.inbound_apply_result(uuid,boolean,text)',
    'public.inbound_messages_list(int,timestamptz,uuid)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE ALL ON public.inbound_secrets, public.inbound_messages FROM pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'ALTER TABLE public.inbound_secrets OWNER TO pmis_definer';
    EXECUTE 'ALTER TABLE public.inbound_messages OWNER TO pmis_definer';
  END IF;
END $$;
