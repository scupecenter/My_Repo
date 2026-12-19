-- 12522_passkey_discoverable_stepup: trust item 22 — discoverable passkeys with user verification,
-- and a fresh, purpose-and-context-bound step-up grant for high-assurance signing. Revoked or cloned
-- credentials refuse and notify. The policy setting security.passkey_policy is declared once in the
-- settings registry (9640) and edited/deleted from Settings > Security > Passkeys through the engine's
-- one write/delete doors (admin_save_setting / admin_delete_setting); deleting it restores the safe
-- defaults below. Grants are written and consumed only through SECURITY DEFINER doors; the application
-- role holds no direct grant on passkey_stepup_grants. Mirror: db/sql/12522_passkey_discoverable_stepup.sql.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.passkey_policy',
  '{"discoverable_enabled": true, "require_user_verification": true, "stepup_signing_seconds": 120, "high_assurance_purposes": ["signing"], "notify_on_revoke": true, "notify_on_clone": true}'::jsonb,
  'Passkey policy (trust item 22): discoverable credentials, mandatory user verification, fresh step-up window for high-assurance signing, revoke/clone notices.',
  now())
ON CONFLICT (key) DO NOTHING;

-- Declared once in the settings registry (9640): global layer only, object value with the editable
-- fields required, edited on the Passkeys security screen, reason + step-up + confirmation audited.
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers, sensitive) VALUES
  ('security.passkey_policy', 'security', 'object',
   '{"discoverable_enabled": true, "require_user_verification": true, "stepup_signing_seconds": 120, "high_assurance_purposes": ["signing"], "notify_on_revoke": true, "notify_on_clone": true}'::jsonb,
   'admin_set_passkey_policy', '/settings/passkeys',
   'Passkey policy (trust item 22): discoverable credentials, mandatory user verification, fresh step-up window for high-assurance signing, revoke/clone notices.',
   'passkey policy declaration (12522)', now(), ARRAY['global'],
   '{"required_keys":["discoverable_enabled","require_user_verification","stepup_signing_seconds","high_assurance_purposes","notify_on_revoke","notify_on_clone"]}'::jsonb,
   '{"control":"json","section":"security/passkeys","label_en":"Passkey policy","label_ar":"سياسة مفاتيح المرور","order":95}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/security/passkeys","en":"Passkey policy","ar":"سياسة مفاتيح المرور"}]'::jsonb, false)
ON CONFLICT (key) DO UPDATE SET group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
  default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
  description = EXCLUDED.description, source = EXCLUDED.source, updated_at = now(),
  scopes = EXCLUDED.scopes, validation = EXCLUDED.validation, editor = EXCLUDED.editor,
  audit_policy = EXCLUDED.audit_policy, consumers = EXCLUDED.consumers, sensitive = EXCLUDED.sensitive;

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
DROP POLICY IF EXISTS rls_definer ON passkey_stepup_grants;
CREATE POLICY rls_definer ON passkey_stepup_grants TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true);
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

-- The policy read for the Passkeys screen: sanitised like the API policy() reader, defaults when the
-- row was deleted, version 0 and is_set false then, and the last 20 engine audit rows for the key.
CREATE OR REPLACE FUNCTION passkey_policy_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb; trail jsonb; secs int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.passkey_policy';
  v := CASE WHEN s.key IS NOT NULL AND jsonb_typeof(s.value) = 'object' THEN s.value ELSE '{}'::jsonb END;
  secs := CASE WHEN jsonb_typeof(v -> 'stepup_signing_seconds') = 'number'
    THEN least(900, greatest(30, floor((v ->> 'stepup_signing_seconds')::numeric)::int)) ELSE 120 END;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'at', a.at, 'actor', public.wfe_user_ref(a.actor_id),
      'before', CASE WHEN a.before ? 'value' THEN a.before -> 'value' ELSE NULL END,
      'after', CASE WHEN a.action = 'setting_delete' THEN NULL
                    WHEN a.after ? 'value' THEN a.after -> 'value' ELSE NULL END,
      'reason', a.reason)
    ORDER BY a.at DESC, a.id DESC), '[]'::jsonb)
  INTO trail
  FROM (SELECT * FROM public.audit_log
         WHERE action IN ('setting_update', 'setting_delete')
           AND entity_type = 'setting' AND entity_id = 'security.passkey_policy'
         ORDER BY at DESC, id DESC LIMIT 20) a;
  RETURN jsonb_build_object(
    'discoverable_enabled', CASE WHEN jsonb_typeof(v -> 'discoverable_enabled') = 'boolean' THEN (v ->> 'discoverable_enabled')::boolean ELSE true END,
    'require_user_verification', true,
    'stepup_signing_seconds', secs,
    'high_assurance_purposes', CASE WHEN jsonb_typeof(v -> 'high_assurance_purposes') = 'array'
      AND jsonb_array_length(v -> 'high_assurance_purposes') > 0 THEN v -> 'high_assurance_purposes' ELSE '["signing"]'::jsonb END,
    'notify_on_revoke', CASE WHEN jsonb_typeof(v -> 'notify_on_revoke') = 'boolean' THEN (v ->> 'notify_on_revoke')::boolean ELSE true END,
    'notify_on_clone', CASE WHEN jsonb_typeof(v -> 'notify_on_clone') = 'boolean' THEN (v ->> 'notify_on_clone')::boolean ELSE true END,
    'is_set', (s.key IS NOT NULL AND s.updated_by IS NOT NULL),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', CASE WHEN s.key IS NULL THEN 0 ELSE public.settings_etag('security.passkey_policy') END,
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction"), false),
    'audit_trail', trail);
END $$;

-- The policy write: admin.settings edit for all regions, a reason, the acting admin's own step-up,
-- If-Match, change-only. ONE WRITE DOOR: the row is written by admin_save_setting (9640), audited
-- setting_update. User verification stays mandatory and the high-assurance purposes are preserved:
-- neither can be weakened from the screen.
CREATE OR REPLACE FUNCTION admin_set_passkey_policy(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce(public.app_ctx_stepup(), false) THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'discoverable_enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'notify_on_revoke') <> 'boolean'
     OR jsonb_typeof(p_value -> 'notify_on_clone') <> 'boolean'
     OR jsonb_typeof(p_value -> 'stepup_signing_seconds') <> 'number'
     OR (p_value ->> 'stepup_signing_seconds')::numeric <> floor((p_value ->> 'stepup_signing_seconds')::numeric)
     OR (p_value ->> 'stepup_signing_seconds')::int NOT BETWEEN 30 AND 900 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The passkey policy needs discoverable on or off, a step-up window of 30 to 900 seconds, and the two notice switches.'));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'security.passkey_policy' FOR UPDATE;
  cur := public.passkey_policy_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object(
    'discoverable_enabled', (p_value ->> 'discoverable_enabled')::boolean,
    'require_user_verification', true,
    'stepup_signing_seconds', (p_value ->> 'stepup_signing_seconds')::int,
    'high_assurance_purposes', cur -> 'high_assurance_purposes',
    'notify_on_revoke', (p_value ->> 'notify_on_revoke')::boolean,
    'notify_on_clone', (p_value ->> 'notify_on_clone')::boolean);
  IF (cur ->> 'discoverable_enabled')::boolean = (nxt ->> 'discoverable_enabled')::boolean
     AND (cur ->> 'stepup_signing_seconds')::int = (nxt ->> 'stepup_signing_seconds')::int
     AND (cur ->> 'notify_on_revoke')::boolean = (nxt ->> 'notify_on_revoke')::boolean
     AND (cur ->> 'notify_on_clone')::boolean = (nxt ->> 'notify_on_clone')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the passkey policy in force.'));
  END IF;
  PERFORM public.admin_save_setting('security.passkey_policy', 'global', NULL::text, NULL::uuid, NULL::text, nxt, btrim(p_reason), NULL::integer);
  RETURN public.passkey_policy_state();
END $$;

-- Deleting the policy from the same screen (reason, step-up, If-Match) through the engine's one
-- delete door admin_delete_setting (9640), audited setting_delete; the safe defaults apply again.
-- Deleting when nothing is stored is 409 invalid_transition.
CREATE OR REPLACE FUNCTION admin_delete_passkey_policy(p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce(public.app_ctx_stepup(), false) THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'security.passkey_policy' FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The passkey policy setting is already deleted; the safe defaults apply.'));
  END IF;
  cur := public.passkey_policy_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  PERFORM public.admin_delete_setting('security.passkey_policy', 'global', NULL::text, NULL::uuid, NULL::text, btrim(p_reason));
  RETURN public.passkey_policy_state();
END $$;

-- A fresh step-up grant is minted only here: the signed-in holder, passkeys on, an active credential
-- of their own, a purpose and a context hash, and the policy window (clamped 30 to 900 seconds).
CREATE OR REPLACE FUNCTION passkey_stepup_grant_create(p_purpose text, p_context_hash text, p_credential_id text, p_seconds integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); g record; pol int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.passkey_cfg() ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'passkeys are off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_purpose IS NULL OR char_length(btrim(p_purpose)) NOT BETWEEN 1 AND 80
     OR p_context_hash IS NULL OR p_context_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'bad purpose or context' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auth_passkey k
                  WHERE k.user_id = a AND k.credential_id = p_credential_id AND k.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'that passkey is not active on this account' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The door itself holds the policy window: asking for longer than the stored
  -- security.passkey_policy stepup_signing_seconds (safe default 120 when deleted) gets the policy.
  SELECT CASE WHEN jsonb_typeof(value -> 'stepup_signing_seconds') = 'number'
    THEN least(900, greatest(30, floor((value ->> 'stepup_signing_seconds')::numeric)::int)) ELSE 120 END
    INTO pol FROM public.settings WHERE key = 'security.passkey_policy';
  INSERT INTO public.passkey_stepup_grants (user_id, purpose, context_hash, credential_id, expires_at)
  VALUES (a, btrim(p_purpose), p_context_hash, p_credential_id,
          now() + (least(coalesce(pol, 120), least(900, greatest(30, coalesce(p_seconds, 120)))) * interval '1 second'))
  RETURNING id, expires_at INTO g;
  RETURN jsonb_build_object('grant_id', g.id, 'expires_at', g.expires_at);
END $$;

-- The signing door: one fresh grant, bound to this holder, purpose and context, consumed exactly once.
CREATE OR REPLACE FUNCTION passkey_stepup_grant_consume(p_grant uuid, p_purpose text, p_context_hash text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.passkey_stepup_grants SET used_at = now()
   WHERE id = p_grant AND user_id = a AND purpose = p_purpose
     AND context_hash = p_context_hash AND used_at IS NULL AND expires_at > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Removing a passkey ends every unused grant of the account: a grant minted by the removed key (or
-- any other) never survives it. The holder themselves, or a System Admin for the recovery path.
CREATE OR REPLACE FUNCTION passkey_stepup_grants_revoke(p_user uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); n int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_user <> a AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    RAISE EXCEPTION 'only the account holder or a System Admin ends step-up grants' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.passkey_stepup_grants SET used_at = now() WHERE user_id = p_user AND used_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE ON public.passkey_stepup_grants TO pmis_definer;
  REVOKE ALL ON public.passkey_stepup_grants FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.passkey_stepup_grants FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.passkey_stepup_grants FROM pmis_app;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['auth_passkey_challenge_create(uuid,text,text)', 'auth_passkey_status(uuid,text)',
                           'passkey_policy_state()', 'admin_set_passkey_policy(jsonb,text,integer)',
                           'admin_delete_passkey_policy(text,integer)',
                           'passkey_stepup_grant_create(text,text,text,integer)',
                           'passkey_stepup_grant_consume(uuid,text,text)',
                           'passkey_stepup_grants_revoke(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
