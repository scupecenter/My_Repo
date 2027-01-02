-- 99999989_trust_kek_provider (ARC-06, Master decision 806).
-- Mirror: db/sql/99999989_trust_kek_provider.sql (byte-identical).
-- Envelope KEK provider setting: the KEK lives outside the database
-- (local 0400 file by default, Docker secret, systemd credential, or
-- OpenBao/HashiCorp Vault transit); only wrapped DEKs are stored.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('trust.kek_provider',
  '{"enabled": true, "provider": "local-file", "path": "/etc/pmis/trust-kek.json", "name": "trust-kek", "key_id": "trust-kek", "kek_version": 1, "endpoint": "", "token_path": "/etc/pmis/vault-token"}'::jsonb,
  'Envelope KEK provider (ARC-06): local-file 0400 default, docker-secret, systemd-credential, or vault-transit; KEK never in the database.', now())
ON CONFLICT (key) DO NOTHING;
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('trust.kek_provider', 'trust', 'object',
       '{"enabled": true, "provider": "local-file", "path": "/etc/pmis/trust-kek.json", "name": "trust-kek", "key_id": "trust-kek", "kek_version": 1, "endpoint": "", "token_path": "/etc/pmis/vault-token"}'::jsonb,
       'trust_settings_save', '/settings/security/trust',
       'Envelope KEK provider (ARC-06): local-file 0400 default, docker-secret /run/secrets, systemd LoadCredential, or OpenBao/Vault transit; rotation by kek_version with re-wrap.',
       'ARC-06 decision 806', now(), ARRAY['global'],
       '{"required_keys":["enabled","provider","key_id","kek_version"]}'::jsonb,
       '{"control":"json","section":"trust/kek-provider","label_en":"Envelope KEK provider","label_ar":"مزود مفتاح التغليف KEK","order":806}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/security/trust","en":"Trust","ar":"الثقة"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
