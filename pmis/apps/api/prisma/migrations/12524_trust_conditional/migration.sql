-- 12524_trust_conditional: trust items 4,6,7,16,17,20,21 — conditional slices, each behind its
-- settings switch (off unless its condition is imposed): key registry by purpose with rotation
-- alerts, optional HSM/KMS provider choice, VC external consumer, OAuth service clients with
-- quota and idempotency, Excel legacy deadline. Mirror: db/sql/12524_trust_conditional.sql. Contract 0.15.12524: /trust/* doors.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS trust_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('report_seal','qr_label','excel_template','vendor_update','vendor_license','mobile_signing','file_encryption','context')),
  kid text NOT NULL CHECK (char_length(kid) BETWEEN 1 AND 128),
  key_version integer NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','verify_only','revoked','compromised')),
  provider text NOT NULL DEFAULT 'local' CHECK (provider IN ('local','hsm','kms','pkcs11','aws_kms','azure_key_vault','gcp_kms','vault')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  verify_until timestamptz,
  revoked_at timestamptz,
  revoke_reason text CHECK (revoke_reason IS NULL OR char_length(revoke_reason) <= 500),
  UNIQUE (purpose, kid)
);
COMMENT ON TABLE trust_keys IS 'Trust item 6: key registry by purpose only — no private material; rotation/revocation per purpose.';
CREATE INDEX IF NOT EXISTS trust_keys_purpose_idx ON trust_keys (purpose, status);
CREATE INDEX IF NOT EXISTS trust_keys_version_idx ON trust_keys (purpose, key_version DESC);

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

-- Row security and grants (audit repair): the trust service writes through the
-- database door in the request transaction as the app role, so every write it
-- makes has a matching policy, and nothing wider. Reads and writes of the
-- registry, the OAuth clients and the device revocations need a signed-in
-- actor (app_actor()); the column grants name only the columns each door
-- statement touches. oauth_service_clients.secret_hash is write-only for the
-- app role: it is never granted for SELECT, and the token door verifies a
-- presented secret through trust_oauth_client_verify (owner pmis_definer),
-- which returns the client facts and a boolean, never the stored hash.
-- api_idempotency_keys has no app door yet, so the app role gets no grant and
-- no policy on it (deny-all under FORCE); only the definer and seed paths
-- reach it. No app DELETE or TRUNCATE anywhere; app_grants.sql repeats the
-- same narrowing after its blanket grant.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trust_keys','oauth_service_clients','api_idempotency_keys','mobile_device_revocations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t,
      (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('CREATE POLICY rls_definer ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON %I FROM %s', t,
        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
              AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
             THEN 'sham_app, pmis_app'
             WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
             THEN 'sham_app' ELSE 'pmis_app' END);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON %I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;

-- trust_keys: status list, register (insert or refresh provider/expiry),
-- revoke. revoke_reason is write-only; id and revoked_at are never read back.
-- oauth_service_clients: create and revoke. The SELECT policy exists so the
-- INSERT/UPDATE ... RETURNING id answers; the only SELECT column granted is
-- id and the only UPDATE column is revoked_at (the client delete door).
-- mobile_device_revocations: revoke (insert or refresh reason) and the
-- wipe report update. Only device_id is read back.
-- Policies name their roles (9997): never PUBLIC; the list is the roles that exist.
DO $$
DECLARE roles text;
BEGIN
  SELECT string_agg(quote_ident(r), ', ') INTO roles
    FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r
    JOIN pg_roles ON rolname = r;
  EXECUTE format('CREATE POLICY rls_select ON trust_keys FOR SELECT TO %s USING (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_insert ON trust_keys FOR INSERT TO %s WITH CHECK (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_update ON trust_keys FOR UPDATE TO %s USING (public.app_actor_is_system_admin()) WITH CHECK (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_select ON oauth_service_clients FOR SELECT TO %s USING (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_insert ON oauth_service_clients FOR INSERT TO %s WITH CHECK (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_update ON oauth_service_clients FOR UPDATE TO %s USING (public.app_actor_is_system_admin()) WITH CHECK (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_select ON mobile_device_revocations FOR SELECT TO %s USING (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_insert ON mobile_device_revocations FOR INSERT TO %s WITH CHECK (public.app_actor_is_system_admin())', roles);
  EXECUTE format('CREATE POLICY rls_update ON mobile_device_revocations FOR UPDATE TO %s USING (public.app_actor_is_system_admin()) WITH CHECK (public.app_actor_is_system_admin())', roles);
END $$;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT (purpose, kid, key_version, status, provider, created_at, expires_at, verify_until) ON trust_keys TO %I', r);
      EXECUTE format('GRANT INSERT (purpose, kid, key_version, provider, expires_at) ON trust_keys TO %I', r);
      EXECUTE format('GRANT UPDATE (provider, key_version, expires_at, status, revoked_at, revoke_reason, verify_until) ON trust_keys TO %I', r);
      EXECUTE format('GRANT SELECT (id) ON oauth_service_clients TO %I', r);
      EXECUTE format('GRANT INSERT (name, secret_hash, scopes, quota_per_minute, created_by) ON oauth_service_clients TO %I', r);
      EXECUTE format('GRANT UPDATE (revoked_at) ON oauth_service_clients TO %I', r);
      EXECUTE format('GRANT SELECT (device_id) ON mobile_device_revocations TO %I', r);
      EXECUTE format('GRANT INSERT (device_id, user_id, reason) ON mobile_device_revocations TO %I', r);
      EXECUTE format('GRANT UPDATE (reason, revoked_at, wipe_reported_at, wiped_entries, wiped_actions) ON mobile_device_revocations TO %I', r);
    END IF;
  END LOOP;
END $$;

-- The one read of secret_hash: definer-only. The caller presents the SHA-256
-- of the secret it was given; the stored hash never leaves this function.
CREATE OR REPLACE FUNCTION public.trust_oauth_client_verify(p_client_id uuid, p_secret_hash text)
RETURNS TABLE (id uuid, scopes text[], quota_per_minute integer, revoked_at timestamptz, secret_ok boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.scopes, c.quota_per_minute, c.revoked_at,
         c.secret_hash = p_secret_hash AS secret_ok
  FROM public.oauth_service_clients c
  WHERE c.id = p_client_id AND p_secret_hash ~ '^[0-9a-f]{64}$'
$$;
DO $$
DECLARE r text;
BEGIN
  EXECUTE 'ALTER FUNCTION public.trust_oauth_client_verify(uuid, text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.trust_oauth_client_verify(uuid, text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.trust_oauth_client_verify(uuid, text) TO pmis_definer';
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.trust_oauth_client_verify(uuid, text) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Data reset classification (0152 coverage guard): all four tables are KEEP.
-- The key registry and the OAuth clients are access configuration and
-- evidence (like api_tokens), the idempotency entries are transient request
-- state (like idempotency_keys), and a device revocation is identity
-- evidence; none holds project data. The plan stored text is patched in
-- place (first occurrence only) and idempotently, after the latest keep
-- anchor present at replay time; docs/ops/data-reset.md carries the same
-- decision rows. The reset role grants are in the loop above.
DO $$
DECLARE def text; anchor text; pos int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''trust_keys''' IN def) = 0 THEN
    anchor := CASE WHEN position('''map_google_key''' IN def) > 0 THEN '''map_google_key'''
                   WHEN position('''import_column_mappings''' IN def) > 0 THEN '''import_column_mappings'''
                   ELSE '''region_aliases''' END;
    pos := position(anchor IN def);
    IF pos = 0 THEN RAISE EXCEPTION '12524: data_reset_plan keep anchor not found'; END IF;
    def := substring(def, 1, pos + length(anchor) - 1)
        || ', ''trust_keys'', ''oauth_service_clients'', ''api_idempotency_keys'', ''mobile_device_revocations'''
        || substring(def, pos + length(anchor));
    EXECUTE def;
  END IF;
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

-- Trust activation secrets (quota 3): ONE sealed secret slot per activation
-- kind (key_provider, verifiable_credential). The value is AES-GCM sealed by
-- the API before it reaches the database; the app role can neither read nor
-- write the table directly — only the definer doors below, and the read door
-- answers the sealed text to the server-side service alone. Wipe deletes the
-- row (the secret is gone, not flagged). No server environment is involved.
CREATE TABLE IF NOT EXISTS trust_activation_secrets (
  kind text PRIMARY KEY CHECK (kind IN ('key_provider','verifiable_credential','excel_signing','vendor_keys')),
  secret_enc text NOT NULL,
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE trust_activation_secrets IS 'Quota 3: sealed activation secrets (HSM/KMS credential, VC signing key); definer doors only, wipe deletes.';
ALTER TABLE trust_activation_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE trust_activation_secrets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON trust_activation_secrets;
DROP POLICY IF EXISTS rls_definer ON trust_activation_secrets;
DO $$
BEGIN
  EXECUTE format('CREATE POLICY rls_seed_write ON trust_activation_secrets FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())',
    (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
END $$;
CREATE POLICY rls_definer ON trust_activation_secrets FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
REVOKE ALL ON trust_activation_secrets FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON trust_activation_secrets TO pmis_definer;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON trust_activation_secrets FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON trust_activation_secrets TO pmis_reset_owner;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.trust_secret_save(p_kind text, p_secret_enc text, p_clear boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust secret: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('key_provider','verifiable_credential','excel_signing','vendor_keys') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_clear THEN
    DELETE FROM public.trust_activation_secrets WHERE kind = p_kind;
    RETURN false;
  END IF;
  IF p_secret_enc IS NULL OR char_length(p_secret_enc) < 10 THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.trust_activation_secrets (kind, secret_enc, updated_by)
  VALUES (p_kind, p_secret_enc, public.app_actor())
  ON CONFLICT (kind) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.trust_secret_read(p_kind text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT secret_enc FROM public.trust_activation_secrets WHERE kind = p_kind
$$;
CREATE OR REPLACE FUNCTION public.trust_secret_status()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'key_provider', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'key_provider'),
    'verifiable_credential', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'verifiable_credential'),
    'excel_signing', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'excel_signing'),
    'vendor_keys', EXISTS (SELECT 1 FROM public.trust_activation_secrets WHERE kind = 'vendor_keys'))
$$;
CREATE OR REPLACE FUNCTION public.trust_oauth_wipe()
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust oauth wipe: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.oauth_service_clients;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
DO $$
DECLARE r text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['trust_secret_save(text, text, boolean)','trust_secret_read(text)','trust_secret_status()','trust_oauth_wipe()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
DO $$
DECLARE def text; pos int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''trust_activation_secrets''' IN def) = 0 AND position('''trust_keys''' IN def) > 0 THEN
    pos := position('''trust_keys''' IN def);
    def := substring(def, 1, pos + length('''trust_keys''') - 1)
        || ', ''trust_activation_secrets''' || substring(def, pos + length('''trust_keys'''));
    EXECUTE def;
  END IF;
END $$;
