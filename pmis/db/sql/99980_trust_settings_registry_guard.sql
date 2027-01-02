-- 99980_trust_settings_registry_guard: the four trust.* settings keys declared in the central registry.
-- Mirror: db/sql/99980_trust_settings_registry_guard.sql (kept byte-identical).
--
-- Migration 12524 seeds trust.key_rotation, trust.key_provider, trust.verifiable_credential and
-- trust.oauth_service but replays before 9639 creates settings_registry in lexical order, so the
-- declarations live here, after both (same pattern as 9989). Each key is declared once with its exact
-- seed default, global scope, its owner door (the trust settings save door), its screen
-- (Settings > Security > Trust), Arabic/English editor labels, audit policy and where-used consumers,
-- so the registry completeness check stays empty. Every slice stays off by default; no default changes
-- and an admin-set value is never touched. Sealed secrets are never registry values. No permission,
-- role or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('trust.key_rotation', 'trust', 'object', '{"alert_days": [90, 30, 7], "overlap_days": 180, "freeze_new_on_expiry": true}'::jsonb, 'trust_settings_save', '/settings/security/trust', 'Key rotation (trust item 6): expiry alerts, verify-only overlap, freeze new signing on expiry.',
   'trust settings registry guard (99980): key seeded by 12524, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["alert_days","overlap_days","freeze_new_on_expiry"]}'::jsonb, '{"control":"json","section":"security/trust","label_en":"Trust key rotation","label_ar":"تدوير مفاتيح الثقة","order":140}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/trust","en":"Trust settings","ar":"إعدادات الثقة"},{"surface":"api","route":"POST /trust/settings","en":"Trust settings save door","ar":"باب حفظ إعدادات الثقة"}]'::jsonb),
  ('trust.key_provider', 'trust', 'object', '{"imposed": false, "by_purpose": {}}'::jsonb, 'trust_settings_save', '/settings/security/trust', 'HSM/KMS/PKCS11 provider (trust item 7): off unless imposed; per-purpose provider, fail closed, no local fallback.',
   'trust settings registry guard (99980): key seeded by 12524, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["imposed","by_purpose"]}'::jsonb, '{"control":"json","section":"security/trust","label_en":"Trust key provider (HSM/KMS)","label_ar":"مزود مفاتيح الثقة","order":141}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/trust","en":"Trust settings","ar":"إعدادات الثقة"},{"surface":"api","route":"POST /trust/settings","en":"Trust settings save door","ar":"باب حفظ إعدادات الثقة"}]'::jsonb),
  ('trust.verifiable_credential', 'trust', 'object', '{"external_consumer_enabled": false, "issuer_did": "", "status_path": "/api/v1/qr-labels/verify"}'::jsonb, 'trust_settings_save', '/settings/security/trust', 'Verifiable credentials (trust item 4): only for a named external consumer; signed QR stays the default.',
   'trust settings registry guard (99980): key seeded by 12524, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["external_consumer_enabled","issuer_did","status_path"]}'::jsonb, '{"control":"json","section":"security/trust","label_en":"Verifiable credentials","label_ar":"بيانات الاعتماد القابلة للتحقق","order":142}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/trust","en":"Trust settings","ar":"إعدادات الثقة"},{"surface":"api","route":"POST /trust/settings","en":"Trust settings save door","ar":"باب حفظ إعدادات الثقة"}]'::jsonb),
  ('trust.oauth_service', 'trust', 'object', '{"enabled": false, "token_ttl_seconds": 900, "default_quota_per_minute": 120}'::jsonb, 'trust_settings_save', '/settings/security/trust', 'OAuth client-credentials service API (trust item 21): off by default; scopes, quota, idempotency per client.',
   'trust settings registry guard (99980): key seeded by 12524, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","token_ttl_seconds","default_quota_per_minute"]}'::jsonb, '{"control":"json","section":"security/trust","label_en":"Trust OAuth service","label_ar":"خدمة OAuth للثقة","order":143}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/trust","en":"Trust settings","ar":"إعدادات الثقة"},{"surface":"api","route":"POST /trust/settings","en":"Trust settings save door","ar":"باب حفظ إعدادات الثقة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
