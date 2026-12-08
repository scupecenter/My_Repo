-- ---------------------------------------------------------------------------------------------------------------------
-- 1701_bi_feed: the base of a read-only reporting feed for Power BI, Tableau and similar tools. SWITCHED OFF by default.
-- Mirror: db/sql/1701_bi_feed.sql (kept identical to prisma/migrations/1701_bi_feed/migration.sql). Stacked on 0890_api_tokens.
-- 1. Setting integrations.bi_feed {enabled:false, row_cap:1000, owner_ids:[]}: one audited door (admin_set_bi_feed), System Admin only.
-- 2. A new personal-token scope reports:bi_read (api_token_scopes). It may be held alone, and only by a token whose owner is on owner_ids
--    while the feed is on. The owners are ordinary accounts a System Admin names for this (assign them one narrow region with the usual user
--    admin); region RLS applies to the token as to any account. bi_feed_gate() re-checks on every call, so switching off or removing an
--    owner stops the feed at once.
-- 3. bi_feed_audit_read(): one audit row for every read of the feed (dataset, rows, page and the id of the API token that made it). 0890 audits only refusals and last use.
-- No new table, no view, no table grant, no role, no permission key. Function EXECUTE follows the 0890 convention.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON users TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('integrations.bi_feed', '{"enabled": false, "row_cap": 1000, "owner_ids": []}'::jsonb,
        'Reporting feed for BI tools (1701): off by default. Changed only through admin_set_bi_feed.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_bi_feed ON settings;
DROP TRIGGER IF EXISTS b_settings_bi_feed_update ON settings;
DROP TRIGGER IF EXISTS b_settings_bi_feed_delete ON settings;
CREATE TRIGGER b_settings_bi_feed BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'integrations.bi_feed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_bi_feed_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.bi_feed' OR NEW.key = 'integrations.bi_feed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_bi_feed_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.bi_feed') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION bi_feed_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean := false; cap int := 1000; owners jsonb := '[]'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.bi_feed';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
  IF jsonb_typeof(v -> 'row_cap') = 'number' AND (v ->> 'row_cap') ~ '^[0-9]+$' AND (v ->> 'row_cap')::int BETWEEN 100 AND 5000 THEN cap := (v ->> 'row_cap')::int; END IF;
  IF jsonb_typeof(v -> 'owner_ids') = 'array' THEN owners := v -> 'owner_ids'; END IF;
  RETURN jsonb_build_object('enabled', en, 'row_cap', cap, 'owner_ids', owners);
END $$;

CREATE OR REPLACE FUNCTION bi_feed_require_admin() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the BI feed.'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION bi_feed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_feed_cfg();
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_feed';
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'row_cap', c -> 'row_cap', 'owner_ids', c -> 'owner_ids',
    'owners', coalesce((SELECT jsonb_agg(public.wfe_user_ref(u.id) ORDER BY u.id)
                          FROM public.users u WHERE u.id::text IN (SELECT jsonb_array_elements_text(c -> 'owner_ids'))), '[]'::jsonb),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.bi_feed'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_bi_feed(p_enabled boolean, p_row_cap integer, p_owner_ids uuid[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; ids uuid[] := coalesce(p_owner_ids, ARRAY[]::uuid[]);
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the BI feed is on.'); END IF;
  IF p_row_cap IS NULL OR p_row_cap NOT BETWEEN 100 AND 5000 THEN PERFORM public.wfe_err1('/row_cap', 'invalid', 'row_cap is 100 to 5000.'); END IF;
  IF cardinality(ids) > 20 THEN PERFORM public.wfe_err1('/owner_ids', 'invalid', 'At most 20 owner accounts.'); END IF;
  IF p_enabled AND cardinality(ids) = 0 THEN PERFORM public.wfe_err1('/owner_ids', 'required', 'Name at least one owner account before switching the feed on.'); END IF;
  -- an owner is an active ordinary account: never a System Admin, never a break-glass account
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (
       SELECT 1 FROM public.users u WHERE u.id = x AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass AND NOT public.app_user_is_system_admin(u.id))) THEN
    PERFORM public.wfe_err1('/owner_ids', 'not_allowed', 'An owner is an active account that is not a System Admin.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_feed', '{"enabled": false, "row_cap": 1000, "owner_ids": []}'::jsonb,
          'Reporting feed for BI tools (1701): off by default. Changed only through admin_set_bi_feed.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_feed' FOR UPDATE;
  cur := public.bi_feed_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'row_cap')::int = p_row_cap
     AND (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM jsonb_array_elements_text(cur -> 'owner_ids') x)
       = (SELECT coalesce(array_agg(x::text ORDER BY x::text), ARRAY[]::text[]) FROM unnest(ids) x) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the BI feed settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'row_cap', p_row_cap, 'owner_ids', to_jsonb(ARRAY(SELECT x::text FROM unnest(ids) x ORDER BY x::text))),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_feed';
  res := public.bi_feed_state();
  PERFORM public.log_audit_write('bi_feed_update', 'setting', 'integrations.bi_feed',
    jsonb_build_object('enabled', cur -> 'enabled', 'row_cap', cur -> 'row_cap', 'owner_ids', cur -> 'owner_ids'),
    jsonb_build_object('enabled', res -> 'enabled', 'row_cap', res -> 'row_cap', 'owner_ids', res -> 'owner_ids'), btrim(p_reason));
  RETURN res;
END $$;

-- The scope list gains reports:bi_read.
CREATE OR REPLACE FUNCTION api_token_scopes() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['sites:read', 'registers:read', 'dashboard:read', 'reports:read', 'warehouse:read', 'as_built:read', 'reports:bi_read']::text[];
$$;

-- Every call of the feed passes here first (the actor is the token owner). Returns the row cap; refuses when the feed is off or the owner is not named.
CREATE OR REPLACE FUNCTION bi_feed_gate() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.bi_feed_cfg(); a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The BI feed is switched off (Settings > Data > BI feed).'));
  END IF;
  IF NOT (c -> 'owner_ids') ? a::text THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account is not an owner of the BI feed.'));
  END IF;
  RETURN (c ->> 'row_cap')::int;
END $$;

-- One audit row per read of the feed.
CREATE OR REPLACE FUNCTION bi_feed_audit_read(p_dataset text, p_rows integer, p_page integer, p_token uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('bi_feed_read', 'bi_dataset', p_dataset, NULL,
    jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0), 'page', greatest(coalesce(p_page, 1), 1), 'token_id', p_token), 'BI feed read');
END $$;

-- Token creation: replaces 0890's door with the same rules plus the BI rule (the scope stands alone, the feed is on, the creator is a named owner).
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
  IF 'reports:bi_read' = ANY (p_scopes) THEN
    IF cardinality(p_scopes) <> 1 THEN PERFORM public.wfe_err1('/scopes', 'not_allowed', 'The BI scope is held alone.'); END IF;
    PERFORM public.bi_feed_gate();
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_feed_cfg()', 'bi_feed_require_admin()', 'bi_feed_state()', 'admin_set_bi_feed(boolean,integer,uuid[],text,integer)', 'api_token_scopes()',
      'bi_feed_gate()', 'bi_feed_audit_read(text,integer,integer,uuid)', 'api_token_create(text,text[],timestamptz,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION bi_feed_state(), admin_set_bi_feed(boolean, integer, uuid[], text, integer), bi_feed_gate(), bi_feed_audit_read(text, integer, integer, uuid),
      api_token_create(text, text[], timestamptz, text, text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_feed_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'integrations.bi_feed', 'enabled', false, 'row_cap', 1000, 'scope', 'reports:bi_read',
          'read', jsonb_build_array('bi_feed_state'), 'write', jsonb_build_array('admin_set_bi_feed'), 'audit', jsonb_build_array('bi_feed_update', 'bi_feed_read')),
        'BI feed base (migration 1701): read only, off by default.');
