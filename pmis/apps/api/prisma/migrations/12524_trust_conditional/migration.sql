-- 12524_trust_conditional: trust items 4,6,7,16,17,20,21 — conditional slices, each behind its
-- settings switch (off unless its condition is imposed): key registry by purpose with rotation
-- alerts, optional HSM/KMS provider choice, VC external consumer, OAuth service clients with
-- quota and idempotency, Excel legacy deadline. Mirror: db/sql/12524_trust_conditional.sql.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS trust_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('report_seal','qr_label','excel_template','vendor_update','vendor_license','mobile_signing','file_encryption','context')),
  kid text NOT NULL CHECK (char_length(kid) BETWEEN 1 AND 128),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','verify_only','revoked','compromised')),
  provider text NOT NULL DEFAULT 'local' CHECK (provider IN ('local','hsm','kms','pkcs11')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  verify_until timestamptz,
  revoked_at timestamptz,
  revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) <= 500),
  UNIQUE (purpose, kid)
);
COMMENT ON TABLE trust_keys IS 'Trust item 6: key registry by purpose only — no private material; rotation/revocation per purpose.';
CREATE INDEX IF NOT EXISTS trust_keys_purpose_idx ON trust_keys (purpose, status);

CREATE TABLE IF NOT EXISTS oauth_service_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  secret_hash text NOT NULL CHECK (secret_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL DEFAULT '{}',
  quota_per_minute integer NOT NULL DEFAULT 120 CHECK (quota_per_minute BETWEEN 1 AND 100000),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
COMMENT ON TABLE oauth_service_clients IS 'Trust item 21: OAuth client-credentials service clients; secret stored as hash only.';

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
  client_id uuid NOT NULL REFERENCES oauth_service_clients (id) ON DELETE CASCADE,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
  body_hash text NOT NULL CHECK (body_hash ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, idempotency_key)
);
COMMENT ON TABLE api_idempotency_keys IS 'Trust item 21: a retried service write runs once and replays its first result.';

CREATE TABLE IF NOT EXISTS mobile_device_revocations (
  device_id text PRIMARY KEY CHECK (char_length(device_id) BETWEEN 1 AND 128),
  user_id uuid REFERENCES users (id),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 500),
  revoked_at timestamptz NOT NULL DEFAULT now(),
  wipe_reported_at timestamptz,
  wiped_entries integer,
  wiped_actions integer
);
COMMENT ON TABLE mobile_device_revocations IS 'Trust item 20: revoked mobile devices; wipe of the sealed offline queue is reported back here.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trust_keys','oauth_service_clients','api_idempotency_keys','mobile_device_revocations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT USING (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO sham_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO pmis_app', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO settings (key, value, description, updated_at) VALUES
 ('trust.key_rotation', '{"alert_days": [90, 30, 7], "overlap_days": 180, "freeze_new_on_expiry": true}'::jsonb,
  'Key rotation (trust item 6): expiry alerts, verify-only overlap, freeze new signing on expiry.', now()),
 ('trust.key_provider', '{"imposed": false, "by_purpose": {}}'::jsonb,
  'HSM/KMS/PKCS11 provider (trust item 7): off unless imposed; per-purpose provider, fail closed, no local fallback.', now()),
 ('trust.verifiable_credential', '{"external_consumer_enabled": false, "issuer_did": "", "status_path": "/api/v1/qr-labels/verify"}'::jsonb,
  'Verifiable credentials (trust item 4): only for a named external consumer; signed QR stays the default.', now()),
 ('trust.oauth_service', '{"enabled": false, "token_ttl_seconds": 900, "default_quota_per_minute": 120}'::jsonb,
  'OAuth client-credentials service API (trust item 21): off by default; scopes, quota, idempotency per client.', now())
ON CONFLICT (key) DO NOTHING;
