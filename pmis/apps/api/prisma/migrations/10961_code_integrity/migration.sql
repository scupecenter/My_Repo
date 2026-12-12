-- 10961_code_integrity (contract 0.15.10961): code-integrity fingerprint over ALL code files and
-- the immediate alert on file modification or an unsigned update attempt.
-- Mirror: db/sql/10961_code_integrity.sql (kept byte-identical).
--
-- The signed manifest (SHA-256 of every code file, Ed25519 vendor signature, generated at
-- packaging with tools/install/code-integrity.mjs; the private key never ships) is verified by
-- CodeIntegrityService at start-up and on the configured interval. This migration adds only:
--   1. the two central settings keys, seeded with their defaults and registered in
--      settings_registry with bilingual (English/Arabic) labels, edited by a System Admin in
--      Settings > Registry through admin_save_setting (reason required, audited there):
--        security.code_integrity  {enabled, strict_mode, check_interval_minutes, exclusions,
--                                  manifest_path, public_key_path, code_root}
--        security.integrity_alerts {enabled, channels, recipient_user_ids, recipient_roles,
--                                  throttle_minutes, alert_on_tamper, alert_on_unsigned_update}
--   2. integrity_record_alert(): the one door a detection takes. It always writes the audit row
--      (code_integrity_detected), then, unless the same kind already alerted inside the throttle
--      window, writes code_integrity_alert and sends the immediate central notification through
--      notify() (event security_alert) to the configured recipient user ids, or to the System
--      Admins (notify_admin_ids()) when none are configured. Channels ride in the audit detail
--      and the notification policy/matrix routes them; in_app and email are the defaults.
-- Door proof in the database (the 9485/9486 rule): a signed-in person (app_actor()) or a signed
-- job (app_ctx_get('job_name')); no context is refused. No table, no RLS, no permission key.
-- EXECUTE only, granted like notify_admins.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('security.code_integrity',
   '{"enabled":true,"strict_mode":false,"check_interval_minutes":60,"exclusions":[],"manifest_path":"","public_key_path":"","code_root":""}'::jsonb,
   'Code integrity fingerprint over all code files: signed manifest verification at start-up and on the check interval (10961).', now()),
  ('security.integrity_alerts',
   '{"enabled":true,"channels":["in_app","email"],"recipient_user_ids":[],"recipient_roles":["system_admin"],"throttle_minutes":60,"alert_on_tamper":true,"alert_on_unsigned_update":true}'::jsonb,
   'Immediate alert on file modification or an unsigned update attempt: channels, recipients and throttle (10961).', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.code_integrity', 'security', 'object',
   '{"enabled":true,"strict_mode":false,"check_interval_minutes":60,"exclusions":[],"manifest_path":"","public_key_path":"","code_root":""}'::jsonb,
   'admin_save_setting', '/settings/registry',
   'Code integrity fingerprint (all code files): verify the vendor-signed SHA-256 manifest at start-up and every check_interval_minutes; strict_mode refuses to start on tampering; exclusions are path patterns; empty paths use the packaged defaults. بصمة سلامة الكود لكل ملفات الكود.',
   'code integrity (10961): signed manifest generation tool, start-up/interval verification, tamper audit',
   now(), ARRAY['global'],
   '{"required_keys":["enabled","strict_mode","check_interval_minutes","exclusions"]}'::jsonb,
   '{"control":"json","section":"security/integrity","label_en":"Code integrity fingerprint (all code files)","label_ar":"بصمة سلامة الكود (كل ملفات الكود)","order":120,"fields":{"enabled":{"label_en":"Verify code integrity","label_ar":"التحقق من سلامة الكود"},"strict_mode":{"label_en":"Strict mode: refuse to start when tampering is found","label_ar":"الوضع الصارم: رفض التشغيل عند اكتشاف عبث"},"check_interval_minutes":{"label_en":"Integrity check interval (minutes)","label_ar":"فاصل التحقق من السلامة (دقائق)"},"exclusions":{"label_en":"Excluded paths","label_ar":"المسارات المستثناة"},"manifest_path":{"label_en":"Signed manifest path (empty = packaged default)","label_ar":"مسار بيان السلامة الموقّع (فارغ = الافتراضي)"},"public_key_path":{"label_en":"Vendor public key path (empty = packaged default)","label_ar":"مسار المفتاح العام (فارغ = الافتراضي)"},"code_root":{"label_en":"Code root path (empty = auto-detected)","label_ar":"مسار جذر الكود (فارغ = اكتشاف تلقائي)"}}}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"CodeIntegrityService","en":"Start-up and interval integrity verification","ar":"التحقق من السلامة عند التشغيل ودوريًا"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('security.integrity_alerts', 'security', 'object',
   '{"enabled":true,"channels":["in_app","email"],"recipient_user_ids":[],"recipient_roles":["system_admin"],"throttle_minutes":60,"alert_on_tamper":true,"alert_on_unsigned_update":true}'::jsonb,
   'admin_save_setting', '/settings/registry',
   'Immediate integrity alerts through the central notifications: channels (in_app, email, sms, whatsapp, push), recipient user ids (empty = System Admins) and roles, throttle_minutes between repeat alerts, and the tamper / unsigned-update switches. تنبيهات السلامة الفورية.',
   'code integrity (10961): immediate alert on file modification or unsigned update attempt',
   now(), ARRAY['global'],
   '{"required_keys":["enabled","channels","throttle_minutes"]}'::jsonb,
   '{"control":"json","section":"security/integrity","label_en":"Immediate integrity alerts","label_ar":"تنبيهات السلامة الفورية","order":121,"fields":{"enabled":{"label_en":"Send integrity alerts immediately","label_ar":"إرسال تنبيهات السلامة فورًا"},"channels":{"label_en":"Alert channels (in_app, email, sms, whatsapp, push)","label_ar":"قنوات التنبيه (داخل النظام، بريد، رسائل، واتساب، دفع)"},"recipient_user_ids":{"label_en":"Alert recipient user ids (empty = System Admins)","label_ar":"معرّفات مستلمي التنبيه (فارغ = مديرو النظام)"},"recipient_roles":{"label_en":"Alert recipient roles","label_ar":"أدوار مستلمي التنبيه"},"throttle_minutes":{"label_en":"Alert throttle (minutes between repeat alerts)","label_ar":"تهدئة التنبيه (دقائق بين التنبيهات المتكررة)"},"alert_on_tamper":{"label_en":"Alert on file modification","label_ar":"التنبيه عند تعديل ملف"},"alert_on_unsigned_update":{"label_en":"Alert on unsigned update attempt","label_ar":"التنبيه عند محاولة تحديث غير موقّع"}}}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"integrity_record_alert","en":"Immediate central notification on tamper or unsigned update","ar":"إشعار مركزي فوري عند العبث أو التحديث غير الموقّع"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION integrity_record_alert(
  p_kind text, p_detail jsonb, p_throttle_minutes integer, p_channels text[],
  p_recipient_ids uuid[], p_title text, p_body text
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  recipients uuid[];
  throttled boolean;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'permission denied: integrity_record_alert needs a signed-in person or a signed job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind NOT IN ('code_tamper', 'unsigned_update') THEN
    RAISE EXCEPTION 'bad integrity alert kind' USING ERRCODE = 'raise_exception';
  END IF;
  -- Every detection is audited, throttled or not.
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('code_integrity_detected', 'workflow', NULL,
          coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('kind', p_kind),
          'Code integrity detection (10961): ' || p_kind);
  throttled := coalesce(p_throttle_minutes, 0) > 0 AND EXISTS (
    SELECT 1 FROM public.audit_log
    WHERE action = 'code_integrity_alert' AND after ->> 'kind' = p_kind
      AND at > now() - make_interval(mins => p_throttle_minutes));
  IF throttled THEN
    RETURN false;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('code_integrity_alert', 'workflow', NULL,
          coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('kind', p_kind, 'channels', to_jsonb(coalesce(p_channels, ARRAY[]::text[]))),
          'Immediate code integrity alert (10961): ' || p_kind);
  recipients := CASE
    WHEN p_recipient_ids IS NOT NULL AND cardinality(p_recipient_ids) > 0 THEN p_recipient_ids
    ELSE ARRAY(SELECT public.notify_admin_ids())
  END;
  IF cardinality(recipients) > 0
     AND (p_channels IS NULL OR p_channels && ARRAY['in_app', 'email']) THEN
    PERFORM public.notify('security_alert', 'workflow', NULL, recipients, p_title, p_body, '/settings/registry');
  END IF;
  RETURN true;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION integrity_record_alert(text,jsonb,integer,text[],uuid[],text,text) OWNER TO pmis_definer;
    GRANT EXECUTE ON FUNCTION integrity_record_alert(text,jsonb,integer,text[],uuid[],text,text) TO pmis_definer;
  END IF;
  REVOKE ALL ON FUNCTION integrity_record_alert(text,jsonb,integer,text[],uuid[],text,text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION integrity_record_alert(text,jsonb,integer,text[],uuid[],text,text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('code_integrity_applied', 'workflow', NULL,
        jsonb_build_object('migration', 10961, 'settings', 2),
        'Code integrity fingerprint over all code files + immediate tamper/unsigned-update alert settings and door (migration 10961, contract 0.15.10961).');
