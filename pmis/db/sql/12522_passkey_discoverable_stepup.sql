-- 12522_passkey_discoverable_stepup: trust item 22 — discoverable passkeys with user verification,
-- and a fresh, purpose-and-context-bound step-up grant for high-assurance signing. Revoked or cloned
-- credentials refuse and notify. Mirror: db/sql/12522_passkey_discoverable_stepup.sql.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.passkey_policy',
  '{"discoverable_enabled": true, "require_user_verification": true, "stepup_signing_seconds": 120, "high_assurance_purposes": ["signing"], "notify_on_revoke": true, "notify_on_clone": true}'::jsonb,
  'Passkey policy (trust item 22): discoverable credentials, mandatory user verification, fresh step-up window for high-assurance signing, revoke/clone notices.',
  now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS passkey_stepup_grants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose       text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 80),
  context_hash  text NOT NULL CHECK (context_hash ~ '^[0-9a-f]{64}$'),
  credential_id text NOT NULL CHECK (char_length(credential_id) BETWEEN 16 AND 1400),
  verified_at   timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz
);
COMMENT ON TABLE passkey_stepup_grants IS 'Trust item 22: one fresh passkey step-up, bound to purpose and signing context, consumed once.';
CREATE INDEX IF NOT EXISTS passkey_stepup_grants_user_idx ON passkey_stepup_grants (user_id, expires_at DESC);
ALTER TABLE passkey_stepup_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE passkey_stepup_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON passkey_stepup_grants;
CREATE POLICY rls_select ON passkey_stepup_grants FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON passkey_stepup_grants;
CREATE POLICY rls_seed_write ON passkey_stepup_grants FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- challenge purposes grow: step-up signing gets its own single-use challenge
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.auth_passkey_challenge'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%purpose%' LOOP
    EXECUTE format('ALTER TABLE public.auth_passkey_challenge DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_passkey_challenge_purpose_check') THEN
    ALTER TABLE public.auth_passkey_challenge
      ADD CONSTRAINT auth_passkey_challenge_purpose_check CHECK (purpose IN ('register','authenticate','stepup_signing'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION auth_passkey_challenge_create(p_user uuid, p_hash text, p_purpose text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE until_at timestamptz := now() + interval '5 minutes';
BEGIN
  PERFORM public.passkey_guard(p_user);
  IF NOT (public.passkey_cfg() ->> 'enabled')::boolean THEN RAISE EXCEPTION 'passkeys are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_purpose NOT IN ('register', 'authenticate', 'stepup_signing') THEN RAISE EXCEPTION 'bad purpose' USING ERRCODE = 'invalid_parameter_value'; END IF;
  UPDATE public.auth_passkey_challenge SET used_at = now()
   WHERE user_id = p_user AND purpose = p_purpose AND used_at IS NULL
     AND id NOT IN (SELECT id FROM public.auth_passkey_challenge WHERE user_id = p_user AND purpose = p_purpose AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 9);
  INSERT INTO public.auth_passkey_challenge (challenge_hash, user_id, purpose, expires_at) VALUES (p_hash, p_user, p_purpose, until_at);
  RETURN until_at;
END $$;

-- status of one credential for its owner: active | revoked | unknown (revoked refuses and is told apart from a bad signature)
CREATE OR REPLACE FUNCTION auth_passkey_status(p_user uuid, p_credential text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.passkey_guard(p_user);
  RETURN CASE
    WHEN EXISTS (SELECT 1 FROM public.auth_passkey WHERE user_id = p_user AND credential_id = p_credential AND revoked_at IS NULL) THEN 'active'
    WHEN EXISTS (SELECT 1 FROM public.auth_passkey WHERE user_id = p_user AND credential_id = p_credential) THEN 'revoked'
    ELSE 'unknown' END;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('passkey_revoked' IN def) = 0 AND position(') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)' IN def) > 0 THEN
    def := replace(def, ') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)',
      ',
    (122, ''passkey_revoked'', ''security'', ''Passkey revoked'', ''أُلغي مفتاح مرور'', ''passkey_revoked'', ARRAY[''holder''], false, true, true, true),
    (123, ''passkey_clone_refused'', ''security'', ''Passkey clone refused'', ''رُفض مفتاح مرور منسوخ'', ''passkey_clone_refused'', ARRAY[''holder''], false, true, true, true)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)');
    EXECUTE def;
  END IF;
END $$;

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE ON public.passkey_stepup_grants TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.passkey_stepup_grants TO pmis_app;
    GRANT EXECUTE ON FUNCTION auth_passkey_status(uuid, text) TO pmis_app;
  END IF;
END $$;
