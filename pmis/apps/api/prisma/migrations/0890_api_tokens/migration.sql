-- 0890: personal API tokens, part of the security section.
--
-- WHY. A person sometimes needs a script or a report tool to READ their data without sharing a password. A token is a long random secret that stands for its
-- owner on a short list of read routes. It is OFF until a System Admin turns it on in Settings > Security > API tokens.
--
-- NEVER WIDER THAN THE OWNER. A request with a token runs as its owner in the database (the signed context names the owner), so row security and the owner's
-- rights still decide what comes back. A token can only narrow: GET and HEAD, on the scopes it carries (the API keeps the route list), until its end date.
--   1. The setting security.api_tokens = {"enabled": false, "max_days": 90, "max_per_user": 5}, guarded by settings_guarded_keys like 0291.
--   2. The table api_tokens: the SHA-256 hash and a short prefix only (the secret is never stored and is shown once), the scopes, the end date, revoke data.
--      Written only by the doors below.
--   3. api_tokens_state() (System Admin read), admin_set_api_tokens(...), api_token_create(...), api_token_list(p_all), api_token_revoke(...), and
--      api_token_lookup(p_hash) / api_token_used(p_hash) for the sign-in of a request (no actor yet; keyed by the hash, so only the bearer of the secret can mark a use). Every write has a reason and an audit row.
--   4. The table is a KEEP row in data_reset_plan() (patched in place) with the grants of pmis_reset_owner.
-- Nothing is deleted, no existing permission or default changes, and existing users and sessions are untouched.
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owned by pmis_definer.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON users TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.api_tokens', '{"enabled": false, "max_days": 90, "max_per_user": 5}'::jsonb,
        'Personal API tokens (0890): off by default. A token reads as its owner on chosen scopes until an end date. Changed only through admin_set_api_tokens.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_api_tokens ON settings;
DROP TRIGGER IF EXISTS b_settings_api_tokens_update ON settings;
DROP TRIGGER IF EXISTS b_settings_api_tokens_delete ON settings;
CREATE TRIGGER b_settings_api_tokens BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.api_tokens') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_api_tokens_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.api_tokens' OR NEW.key = 'security.api_tokens') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_api_tokens_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.api_tokens') EXECUTE FUNCTION settings_guarded_keys();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The table
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  prefix text NOT NULL CHECK (char_length(prefix) BETWEEN 6 AND 12),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 40),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users (id),
  revoke_reason text
);
CREATE INDEX api_tokens_user_idx ON api_tokens (user_id, created_at DESC);
COMMENT ON TABLE api_tokens IS '0890: personal API tokens. Only the SHA-256 hash and a short prefix are kept. Written only by api_token_create, api_token_revoke and api_token_used; rows are never deleted.';
REVOKE ALL ON api_tokens FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON api_tokens TO pmis_definer;

CREATE OR REPLACE FUNCTION api_tokens_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_in_admin_path() THEN
    RAISE EXCEPTION 'permission denied: API tokens change only through their audited functions (migration 0890)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an API token row is never deleted (revoke it instead)' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER b_api_tokens_guarded BEFORE INSERT OR UPDATE OR DELETE ON api_tokens FOR EACH ROW EXECUTE FUNCTION api_tokens_guarded();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Config and scopes
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_tokens_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; mx int := 90; per int := 5; en boolean := false;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.api_tokens';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
  IF jsonb_typeof(v -> 'max_days') = 'number' AND (v ->> 'max_days') ~ '^[0-9]+$' AND (v ->> 'max_days')::int BETWEEN 1 AND 365 THEN mx := (v ->> 'max_days')::int; END IF;
  IF jsonb_typeof(v -> 'max_per_user') = 'number' AND (v ->> 'max_per_user') ~ '^[0-9]+$' AND (v ->> 'max_per_user')::int BETWEEN 1 AND 50 THEN per := (v ->> 'max_per_user')::int; END IF;
  RETURN jsonb_build_object('enabled', en, 'max_days', mx, 'max_per_user', per);
END $$;

-- The scopes a token may carry: read of project data, never people, messages, approvals, settings, security, logs or templates.
CREATE OR REPLACE FUNCTION api_token_scopes() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['sites:read', 'registers:read', 'dashboard:read', 'reports:read', 'warehouse:read', 'as_built:read']::text[];
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Doors
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_tokens_require_admin() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages API tokens.'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION api_tokens_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.api_tokens_cfg();
BEGIN
  PERFORM public.api_tokens_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'security.api_tokens';
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'max_days', c -> 'max_days', 'max_per_user', c -> 'max_per_user', 'scopes', to_jsonb(public.api_token_scopes()),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.api_tokens'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_api_tokens(p_enabled boolean, p_max_days integer, p_max_per_user integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.api_tokens_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether API tokens are on.'); END IF;
  IF p_max_days IS NULL OR p_max_days NOT BETWEEN 1 AND 365 THEN PERFORM public.wfe_err1('/max_days', 'invalid', 'max_days is 1 to 365.'); END IF;
  IF p_max_per_user IS NULL OR p_max_per_user NOT BETWEEN 1 AND 50 THEN PERFORM public.wfe_err1('/max_per_user', 'invalid', 'max_per_user is 1 to 50.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.api_tokens', '{"enabled": false, "max_days": 90, "max_per_user": 5}'::jsonb,
          'Personal API tokens (0890): off by default. A token reads as its owner on chosen scopes until an end date. Changed only through admin_set_api_tokens.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.api_tokens' FOR UPDATE;
  cur := public.api_tokens_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'max_days')::int = p_max_days AND (cur ->> 'max_per_user')::int = p_max_per_user THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the API token settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'max_days', p_max_days, 'max_per_user', p_max_per_user),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.api_tokens';
  res := public.api_tokens_state();
  PERFORM public.log_audit_write('api_tokens_update', 'setting', 'security.api_tokens',
    jsonb_build_object('enabled', cur -> 'enabled', 'max_days', cur -> 'max_days', 'max_per_user', cur -> 'max_per_user'),
    jsonb_build_object('enabled', res -> 'enabled', 'max_days', res -> 'max_days', 'max_per_user', res -> 'max_per_user'), btrim(p_reason));
  RETURN res;
END $$;

-- One token as the API shows it. Never the hash.
CREATE OR REPLACE FUNCTION api_token_row(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'name', t.name, 'prefix', t.prefix, 'scopes', to_jsonb(t.scopes), 'expires_at', t.expires_at, 'created_at', t.created_at,
    'last_used_at', t.last_used_at, 'revoked_at', t.revoked_at, 'revoke_reason', t.revoke_reason,
    'owner', coalesce(public.wfe_user_ref(t.user_id), 'null'::jsonb),
    'state', CASE WHEN t.revoked_at IS NOT NULL THEN 'revoked' WHEN t.expires_at <= now() THEN 'expired' ELSE 'active' END)
  FROM public.api_tokens t WHERE t.id = p_id
$$;

-- The caller's own tokens; a System Admin may ask for everyone's (p_all).
CREATE OR REPLACE FUNCTION api_token_list(p_all boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_all, false) THEN PERFORM public.api_tokens_require_admin(); END IF;
  RETURN jsonb_build_object('enabled', (public.api_tokens_cfg() ->> 'enabled')::boolean, 'max_days', public.api_tokens_cfg() -> 'max_days', 'scopes', to_jsonb(public.api_token_scopes()),
    'items', coalesce((SELECT jsonb_agg(public.api_token_row(x.id) ORDER BY x.created_at DESC, x.id::text)
                       FROM (SELECT t.id, t.created_at FROM public.api_tokens t WHERE coalesce(p_all, false) OR t.user_id = a ORDER BY t.created_at DESC, t.id::text LIMIT 200) x), '[]'::jsonb));
END $$;

-- The API makes the secret and sends only its hash and prefix. The caller owns the token.
CREATE OR REPLACE FUNCTION api_token_create(p_name text, p_scopes text[], p_expires_at timestamptz, p_prefix text, p_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb; id uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  c := public.api_tokens_cfg();
  IF NOT (c ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'API tokens are switched off (Settings > Security > API tokens).'));
  END IF;
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 80 THEN PERFORM public.wfe_err1('/name', 'invalid', 'Give the token a name of 1 to 80 characters.'); END IF;
  IF p_scopes IS NULL OR cardinality(p_scopes) = 0 OR EXISTS (SELECT 1 FROM unnest(p_scopes) s WHERE NOT (s = ANY (public.api_token_scopes()))) THEN
    PERFORM public.wfe_err1('/scopes', 'not_allowed', 'Choose at least one scope from the list.');
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() + interval '1 hour' OR p_expires_at > now() + make_interval(days => (c ->> 'max_days')::int) THEN
    PERFORM public.wfe_err1('/expires_at', 'invalid', 'The end date is at least one hour away and at most max_days from now.');
  END IF;
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_prefix IS NULL OR char_length(p_prefix) NOT BETWEEN 6 AND 12 THEN
    PERFORM public.wfe_err1('/token', 'invalid', 'The token hash or prefix is not valid.');
  END IF;
  IF (SELECT count(*) FROM public.api_tokens t WHERE t.user_id = a AND t.revoked_at IS NULL AND t.expires_at > now()) >= (c ->> 'max_per_user')::int THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'You already hold the most tokens allowed. Revoke one first.'));
  END IF;
  INSERT INTO public.api_tokens (user_id, name, prefix, token_hash, scopes, expires_at) VALUES (a, btrim(p_name), p_prefix, p_hash, p_scopes, p_expires_at) RETURNING api_tokens.id INTO id;
  PERFORM public.log_audit_write('api_token_created', 'api_token', id::text, NULL,
    jsonb_build_object('name', btrim(p_name), 'prefix', p_prefix, 'scopes', to_jsonb(p_scopes), 'expires_at', p_expires_at), btrim(p_reason));
  RETURN public.api_token_row(id);
END $$;

-- The owner or a System Admin ends a token at once.
CREATE OR REPLACE FUNCTION api_token_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.api_tokens%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.api_tokens WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR (t.user_id <> a AND NOT coalesce(public.app_actor_is_system_admin(), false)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF t.revoked_at IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The token is already revoked.')); END IF;
  UPDATE public.api_tokens SET revoked_at = now(), revoked_by = a, revoke_reason = btrim(p_reason) WHERE id = p_id;
  PERFORM public.log_audit_write('api_token_revoked', 'api_token', p_id::text, jsonb_build_object('expires_at', t.expires_at), jsonb_build_object('revoked', true), btrim(p_reason));
  RETURN public.api_token_row(p_id);
END $$;

-- For the request guard, before any actor exists: who does this hash stand for, and on which scopes. Null for anything not valid right now.
CREATE OR REPLACE FUNCTION api_token_lookup(p_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'user_id', t.user_id, 'scopes', to_jsonb(t.scopes), 'expires_at', t.expires_at)
  FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
  WHERE t.token_hash = p_hash AND t.revoked_at IS NULL AND t.expires_at > now() AND u.status = 'active' AND u.deleted_at IS NULL
    AND (public.api_tokens_cfg() ->> 'enabled')::boolean
$$;

-- Marks a use, at most once an hour per token (a read of data is not an audit event; refusals are in the security log).
-- Keyed by the token hash, not the row id: only the bearer of the secret can mark its use, so a session cannot touch
-- last_used_at for a token id it does not hold (review item on 0890).
CREATE OR REPLACE FUNCTION api_token_used(p_hash text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.api_tokens SET last_used_at = now()
  WHERE token_hash = p_hash AND revoked_at IS NULL AND expires_at > now() AND (last_used_at IS NULL OR last_used_at < now() - interval '1 hour')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Data reset: KEEP (it belongs to the users, which are kept)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; marker text := '''ui_assets'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('api_tokens' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no ui_assets row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''api_tokens'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.api_tokens TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['api_tokens_guarded()', 'api_tokens_cfg()', 'api_token_scopes()', 'api_tokens_require_admin()', 'api_tokens_state()',
      'admin_set_api_tokens(boolean,integer,integer,text,integer)', 'api_token_row(uuid)', 'api_token_list(boolean)',
      'api_token_create(text,text[],timestamptz,text,text,text)', 'api_token_revoke(uuid,text)', 'api_token_lookup(text)', 'api_token_used(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION api_tokens_state(), admin_set_api_tokens(boolean, integer, integer, text, integer), api_token_list(boolean),
      api_token_create(text, text[], timestamptz, text, text, text), api_token_revoke(uuid, text), api_token_lookup(text), api_token_used(text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('api_tokens_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.api_tokens', 'enabled', false, 'max_days', 90, 'max_per_user', 5, 'table', 'api_tokens',
          'read', jsonb_build_array('api_tokens_state', 'api_token_list'), 'write', jsonb_build_array('admin_set_api_tokens', 'api_token_create', 'api_token_revoke'),
          'audit', jsonb_build_array('api_tokens_update', 'api_token_created', 'api_token_revoked')),
        'Personal API tokens (migration 0890): read only, scoped, hashed, off by default.');
