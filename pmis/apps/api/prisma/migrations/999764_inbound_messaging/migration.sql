-- 999764_inbound_messaging: package 45 in carrier #3887.
-- Two-way inbound WhatsApp/Telegram/SMS + local SMPP: replies, commands and
-- delivery statuses, signature verification, idempotency by provider
-- message id, linked to the local ticket/permit/register reference.
-- Settings OFF by default, sealed secrets, zero env, no parallel register:
-- the record door writes audit + the one automation_event_outbox when it
-- exists in this carrier lineage, guarded so older bases stay safe.
-- Mirror: db/sql/999764_inbound_messaging.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('notifications.inbound',
   '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_system_id":null}'::jsonb,
   'Inbound messaging (999764, package 45): WhatsApp/Telegram/SMS replies, commands, statuses + local SMPP. Sealed secrets in Settings, off by default.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('notifications.inbound', 'registers', 'object',
   '{"enabled":false,"smpp_host":null,"smpp_port":2775,"smpp_system_id":null}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Inbound messaging (999764): enable switch, SMPP host/port/system id; channel secrets write-only.',
   'inbound messaging (999764)', now(), ARRAY['global'],
   '{"required_keys":["enabled","smpp_host","smpp_port","smpp_system_id"]}'::jsonb,
   '{"control":"json","section":"registers/notifications-inbound","label_en":"Inbound WhatsApp/Telegram/SMS/SMPP","label_ar":"الوارد WhatsApp وTelegram وSMS وSMPP","order":766}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/alerts/outbound","en":"Outbound settings","ar":"إعدادات الصادر"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.inbound_message_record(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id text := nullif(p ->> 'provider_message_id', '');
  v_channel text := nullif(p ->> 'channel', '');
BEGIN
  IF v_id IS NULL OR v_channel NOT IN ('whatsapp','telegram','sms','smpp') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'provider_message_id and a known channel are required');
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('inbound:' || v_channel || ':' || v_id, 'notifications',
            'notifications.inbound.' || coalesce(p ->> 'command', 'reply'),
            'inbound_message', coalesce(nullif(p ->> 'ref', ''), v_id))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('inbound_message', 'inbound_message', v_channel || ':' || v_id,
    jsonb_build_object('command', p ->> 'command', 'ref', p ->> 'ref', 'from', p ->> 'from'),
    'inbound message recorded (idempotent by provider id)')
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'provider_message_id', v_id,
    'command', p ->> 'command', 'ref', p ->> 'ref');
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'ALTER FUNCTION public.inbound_message_record(jsonb) OWNER TO pmis_definer';
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.inbound_message_record(jsonb) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.inbound_message_record(jsonb) TO pmis_app';
  END IF;
END $$;
