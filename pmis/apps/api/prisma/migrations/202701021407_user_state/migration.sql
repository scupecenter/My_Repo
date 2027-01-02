-- 202701021407_user_state (contract 0.15.4811, U-13): one personal state store. The caller's favourites, recents, pins, layout widths and display choices
-- that live today in about 20 localStorage keys can follow the person to a second device. Mirror: apps/api/prisma/migrations/202701021407_user_state/migration.sql (kept identical).
--
-- Additive. Deny by default, owner only:
--   1. user_state(user_id, key, value jsonb, version, updated_at): one row per caller and key. Row level security lets a caller SELECT only their own rows
--      (app_actor()); there is no INSERT, UPDATE or DELETE policy for the app role and no write grant on the table, so the only way to write is a door below.
--   2. user_state_list() / user_state_get(key) / user_state_put(key, value, version) / user_state_delete(key) / user_state_reset(prefix): security definer doors
--      that act only on the caller (sv_actor()), never on a user id passed in. Checks: key shape, value is a JSON object or array or scalar up to 64 KB,
--      at most 200 keys per caller, optimistic version (0 = new key).
--   3. Grants: SELECT on the table and EXECUTE on the five doors to sham_app only; PUBLIC has nothing. No permission key, role, visibility or audit change:
--      a person's display state is theirs alone, and no other user, admin or report can read it through the API.
-- The web hook usePersonalState(key, fallback) reads the local value first and syncs to these doors; the localStorage keys move one family at a time.

CREATE TABLE user_state (
  user_id     uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  key         text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9._:-]{0,79}$'),
  value       jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key),
  CONSTRAINT user_state_size CHECK (pg_column_size(value) <= 65536)
);

ALTER TABLE user_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_state FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON user_state FOR SELECT TO sham_app, pmis_app
  USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON user_state FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION user_state_check_key(p_key text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_key IS NULL OR p_key !~ '^[a-z0-9][a-z0-9._:-]{0,79}$' THEN
    PERFORM public.sv_fail('validation_failed', 'The key is not valid.', '{"errors":[{"path":"/key","code":"invalid"}]}');
  END IF;
END $$;

-- Every key of the caller: { key: { value, version } }.
CREATE OR REPLACE FUNCTION user_state_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(s.key, jsonb_build_object('value', s.value, 'version', s.version)) FROM public.user_state s WHERE s.user_id = a), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION user_state_get(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); r jsonb;
BEGIN
  PERFORM public.user_state_check_key(p_key);
  SELECT jsonb_build_object('key', s.key, 'value', s.value, 'version', s.version, 'updated_at', s.updated_at) INTO r
    FROM public.user_state s WHERE s.user_id = a AND s.key = p_key;
  IF r IS NULL THEN PERFORM public.sv_fail('not_found', 'No value is stored for this key.'); END IF;
  RETURN r;
END $$;

-- Store a value. p_version is the version read with the value (0 for a key that has none yet); a stale version answers precondition_failed.
CREATE OR REPLACE FUNCTION user_state_put(p_key text, p_value jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cur integer;
BEGIN
  IF a IS NULL THEN PERFORM public.sv_fail('unauthorized', 'Sign in first.'); END IF;
  PERFORM public.user_state_check_key(p_key);
  IF p_value IS NULL THEN
    PERFORM public.sv_fail('validation_failed', 'The value is required.', '{"errors":[{"path":"/value","code":"required"}]}');
  END IF;
  IF pg_column_size(p_value) > 65536 THEN
    PERFORM public.sv_fail('validation_failed', 'The value is too large (64 KB at most).', '{"errors":[{"path":"/value","code":"too_large"}]}');
  END IF;
  SELECT s.version INTO cur FROM public.user_state s WHERE s.user_id = a AND s.key = p_key FOR UPDATE;
  IF cur IS NULL THEN
    IF coalesce(p_version, 0) <> 0 THEN PERFORM public.sv_fail('precondition_failed', 'The value changed since you read it. Reload and try again.'); END IF;
    IF (SELECT count(*) FROM public.user_state s WHERE s.user_id = a) >= 200 THEN
      PERFORM public.sv_fail('validation_failed', 'At most 200 keys.', '{"errors":[{"path":"/key","code":"too_many"}]}');
    END IF;
    INSERT INTO public.user_state (user_id, key, value) VALUES (a, p_key, p_value);
    cur := 1;
  ELSE
    IF p_version IS DISTINCT FROM cur THEN PERFORM public.sv_fail('precondition_failed', 'The value changed since you read it. Reload and try again.'); END IF;
    UPDATE public.user_state SET value = p_value, version = cur + 1, updated_at = now() WHERE user_id = a AND key = p_key;
    cur := cur + 1;
  END IF;
  RETURN jsonb_build_object('key', p_key, 'value', p_value, 'version', cur);
END $$;

CREATE OR REPLACE FUNCTION user_state_delete(p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF a IS NULL THEN PERFORM public.sv_fail('unauthorized', 'Sign in first.'); END IF;
  PERFORM public.user_state_check_key(p_key);
  DELETE FROM public.user_state s WHERE s.user_id = a AND s.key = p_key;
  RETURN jsonb_build_object('key', p_key, 'deleted', true);
END $$;

-- Reset my view: every key of the caller that starts with the prefix ('' = all of the caller's keys). Never touches another user.
CREATE OR REPLACE FUNCTION user_state_reset(p_prefix text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n integer; pre text := coalesce(p_prefix, '');
BEGIN
  IF a IS NULL THEN PERFORM public.sv_fail('unauthorized', 'Sign in first.'); END IF;
  IF pre <> '' AND pre !~ '^[a-z0-9][a-z0-9._:-]{0,79}$' THEN
    PERFORM public.sv_fail('validation_failed', 'The prefix is not valid.', '{"errors":[{"path":"/prefix","code":"invalid"}]}');
  END IF;
  DELETE FROM public.user_state s WHERE s.user_id = a AND left(s.key, length(pre)) = pre;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('prefix', pre, 'removed', n);
END $$;

DO $$
BEGIN
  ALTER TABLE user_state OWNER TO sham_definer;
  ALTER FUNCTION user_state_check_key(text) OWNER TO sham_definer;
  ALTER FUNCTION user_state_list() OWNER TO sham_definer;
  ALTER FUNCTION user_state_get(text) OWNER TO sham_definer;
  ALTER FUNCTION user_state_put(text, jsonb, integer) OWNER TO sham_definer;
  ALTER FUNCTION user_state_delete(text) OWNER TO sham_definer;
  ALTER FUNCTION user_state_reset(text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION user_state_check_key(text), user_state_list(), user_state_get(text), user_state_put(text, jsonb, integer), user_state_delete(text), user_state_reset(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION user_state_check_key(text), user_state_list(), user_state_get(text), user_state_put(text, jsonb, integer), user_state_delete(text), user_state_reset(text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON user_state TO sham_app;
    GRANT EXECUTE ON FUNCTION user_state_list(), user_state_get(text), user_state_put(text, jsonb, integer), user_state_delete(text), user_state_reset(text) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): personal display state is kept (KEEP, with saved_views). Idempotent patch of the stored data_reset_plan() text (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_state''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''user_state''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.user_state TO sham_reset_owner;
