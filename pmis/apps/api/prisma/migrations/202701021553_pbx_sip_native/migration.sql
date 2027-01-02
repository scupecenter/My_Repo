-- 202701021553_pbx_sip_native: package 53 completion in carrier #4517.
-- Native SIP: sip_mode 'native' speaks SIP itself (REGISTER with digest
-- auth, OPTIONS, INVITE/ACK/BYE/CANCEL, inbound listener) through
-- apps/api/src/integrations/sip-client.ts; 'api' keeps the provider HTTP
-- API. This migration adds the literal settings_registry declaration
-- (OFF by default) for the PBX connection; the sealed envelope gains the
-- sip_password part in code, and calls/extensions/CDR keep the one
-- pbx_* entity set, fingerprint test gate, mapping/conflict policy,
-- pagination, full delete and the one automation_event_outbox (999989).
-- Mirror: apps/api/prisma/migrations/202701021553_pbx_sip_native/migration.sql
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('integrations.pbx', 'integrations', 'object',
       '{"enabled":false,"sip_mode":"native","sip_transport":"udp","sip_port":5060,"sip_expires_seconds":3600,"sip_listen_enabled":false,"sip_listen_port":5060,"direction":"two_way","conflict_policy":"manual","sync_interval_minutes":15,"recording_enabled":false,"webhook_enabled":false}'::jsonb,
       'ext_setting_save', '/settings/security/integrations',
       'PBX / SIP telephony (999840): native SIP REGISTER/OPTIONS/INVITE/ACK/BYE/CANCEL with digest auth and an inbound listener, or the provider HTTP API; sealed api_token/webhook_secret/sip_password, off by default, enabling and every use require a fingerprint-matched native test.',
       'pbx sip native (999840)', now(), ARRAY['global'],
       '{"required_keys":["enabled","sip_mode","direction","conflict_policy"]}'::jsonb,
       '{"control":"json","section":"integrations/pbx","label_en":"PBX / SIP telephony","label_ar":"مقسم الهاتف PBX وSIP","order":840}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/security/integrations","en":"PBX / SIP settings","ar":"إعدادات PBX وSIP"},{"surface":"mobile","route":"/pbx","en":"PBX telephony on mobile","ar":"هاتف PBX على الموبايل"},{"surface":"report","route":"/reports/center","en":"PBX calls report","ar":"تقرير مكالمات PBX"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
      default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
      description = EXCLUDED.description, source = EXCLUDED.source, scopes = EXCLUDED.scopes,
      validation = EXCLUDED.validation, editor = EXCLUDED.editor, audit_policy = EXCLUDED.audit_policy,
      consumers = EXCLUDED.consumers, updated_at = now();
  END IF;
END $$;
