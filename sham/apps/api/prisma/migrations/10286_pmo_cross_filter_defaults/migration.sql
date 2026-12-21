-- 10286: cross-filtering and default dashboards per role (C1-8). Additive: two settings keys, one table, seven functions.
-- The role-to-dashboard map lives in pmo.dashboard_defaults (executive -> portfolio, PMO -> intelligence, delivery -> project),
-- changeable per scope; the caller's favourite dashboard (pmo_user_prefs) overrides the map. The boards that take part in the
-- shared cross-filter live in pmo.cross_filter_boards (all PMO boards by default; a board is switched off by removing it).
-- The shared filter state (project/program/portfolio + time range) travels in the URL and is saved per user as last_filter.
-- Both settings values carry their policy version inside the value ("version": 1, as pmo.dashboard_templates and
-- pmo.hub_dashboard do); the readers expose it as policy_version, apart from the If-Match etag returned as version.
-- The defaults setter accepts the version key back (only 1) and both setters always write it, so a saved value
-- never loses its version. Disabling cross-filter (enabled false, or a board removed) only stops that board sharing
-- the filter; reading never widens. Dashboard cards stay live readings from the owning unit; no hand-written number.
-- A filter only narrows: it never adds rows, and a board the caller cannot open stays hidden.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.dashboard_defaults', '{"version": 1, "executive": "portfolio", "pmo": "intelligence", "delivery": "project"}'::jsonb,
        'Default PMO dashboards per role (10286): executive, PMO and delivery map to a board; changed only through admin_set_pmo_dashboard_defaults.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.cross_filter_boards', '{"version": 1, "enabled": true, "boards": ["portfolio", "intelligence", "project"]}'::jsonb,
        'Boards that take part in the shared cross-filter (10286): all PMO boards by default; changed only through admin_set_pmo_cross_filter_boards.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_dashboard_defaults ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_dashboard_defaults_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_dashboard_defaults_delete ON settings;
CREATE TRIGGER b_settings_pmo_dashboard_defaults BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.dashboard_defaults') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_dashboard_defaults_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.dashboard_defaults' OR NEW.key = 'pmo.dashboard_defaults') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_dashboard_defaults_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.dashboard_defaults') EXECUTE FUNCTION settings_guarded_keys();

DROP TRIGGER IF EXISTS b_settings_pmo_cross_filter_boards ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_cross_filter_boards_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_cross_filter_boards_delete ON settings;
CREATE TRIGGER b_settings_pmo_cross_filter_boards BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.cross_filter_boards') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_cross_filter_boards_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.cross_filter_boards' OR NEW.key = 'pmo.cross_filter_boards') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_cross_filter_boards_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.cross_filter_boards') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE IF NOT EXISTS pmo_user_prefs (
  user_id uuid PRIMARY KEY,
  favourite_dashboard text,
  pmo_role text CHECK (pmo_role IS NULL OR pmo_role IN ('executive', 'pmo', 'delivery')),
  last_filter jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pmo_user_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmo_user_prefs FORCE ROW LEVEL SECURITY;
ALTER TABLE pmo_user_prefs OWNER TO pmis_definer;
REVOKE ALL ON pmo_user_prefs FROM PUBLIC;
GRANT ALL ON pmo_user_prefs TO pmis_definer;
DROP POLICY IF EXISTS pmo_user_prefs_all ON pmo_user_prefs;
CREATE POLICY pmo_user_prefs_all ON pmo_user_prefs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION pmo_dashboard_defaults_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.dashboard_defaults';
  RETURN jsonb_build_object('executive', coalesce(s.value ->> 'executive', 'portfolio'),
    'pmo', coalesce(s.value ->> 'pmo', 'intelligence'),
    'delivery', coalesce(s.value ->> 'delivery', 'project'),
    'policy_version', coalesce((s.value ->> 'version')::integer, 1),
    'version', public.settings_etag('pmo.dashboard_defaults'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_dashboard_defaults(p_map jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; role text; board text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'PMO dashboard defaults: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_map IS NULL OR jsonb_typeof(p_map) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR role IN SELECT jsonb_object_keys(p_map) LOOP
    IF role = 'version' THEN
      IF (p_map ->> 'version') IS DISTINCT FROM '1' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/version', 'invalid', 'Policy version 1.')));
      END IF;
      CONTINUE;
    END IF;
    IF role NOT IN ('executive', 'pmo', 'delivery') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || role, 'unknown_key', 'Only executive, pmo and delivery.')));
    END IF;
    board := p_map ->> role;
    IF board !~ '^[a-z0-9][a-z0-9_-]{0,59}$' OR (board NOT IN ('portfolio', 'intelligence', 'project')
      AND NOT EXISTS (SELECT 1 FROM public.pmo_dashboards WHERE key = board)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || role, 'invalid', 'A base board or an existing dashboard key.')));
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.dashboard_defaults' FOR UPDATE;
  cur := public.pmo_dashboard_defaults_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', 1, 'executive', coalesce(p_map ->> 'executive', cur ->> 'executive'),
      'pmo', coalesce(p_map ->> 'pmo', cur ->> 'pmo'), 'delivery', coalesce(p_map ->> 'delivery', cur ->> 'delivery')),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.dashboard_defaults';
  PERFORM public.log_audit_write('pmo_dashboard_defaults_update', 'setting', 'pmo.dashboard_defaults',
    cur - 'version' - 'updated_at' - 'updated_by' - 'can_edit',
    jsonb_build_object('version', 1, 'executive', coalesce(p_map ->> 'executive', cur ->> 'executive'),
      'pmo', coalesce(p_map ->> 'pmo', cur ->> 'pmo'), 'delivery', coalesce(p_map ->> 'delivery', cur ->> 'delivery')), btrim(p_reason));
  RETURN public.pmo_dashboard_defaults_json();
END $$;

CREATE OR REPLACE FUNCTION pmo_cross_filter_boards_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.cross_filter_boards';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, true),
    'boards', coalesce(s.value -> 'boards', '["portfolio", "intelligence", "project"]'::jsonb),
    'policy_version', coalesce((s.value ->> 'version')::integer, 1),
    'version', public.settings_etag('pmo.cross_filter_boards'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_cross_filter_boards(p_boards text[], p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; b text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'PMO cross-filter boards: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  FOREACH b IN ARRAY coalesce(p_boards, ARRAY[]::text[]) LOOP
    IF b !~ '^[a-z0-9][a-z0-9_-]{0,59}$' OR (b NOT IN ('portfolio', 'intelligence', 'project')
      AND NOT EXISTS (SELECT 1 FROM public.pmo_dashboards WHERE key = b)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/boards', 'invalid', 'Base boards or existing dashboard keys.')));
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.cross_filter_boards' FOR UPDATE;
  cur := public.pmo_cross_filter_boards_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', 1, 'enabled', p_enabled, 'boards', to_jsonb(coalesce(p_boards, ARRAY[]::text[]))),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.cross_filter_boards';
  PERFORM public.log_audit_write('pmo_cross_filter_boards_update', 'setting', 'pmo.cross_filter_boards',
    cur - 'version' - 'updated_at' - 'updated_by' - 'can_edit',
    jsonb_build_object('version', 1, 'enabled', p_enabled, 'boards', to_jsonb(coalesce(p_boards, ARRAY[]::text[]))), btrim(p_reason));
  RETURN public.pmo_cross_filter_boards_json();
END $$;

CREATE OR REPLACE FUNCTION pmo_user_prefs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); p public.pmo_user_prefs%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.pmo_user_prefs WHERE user_id = me;
  RETURN jsonb_build_object('favourite_dashboard', p.favourite_dashboard, 'pmo_role', coalesce(p.pmo_role, 'pmo'),
    'last_filter', coalesce(p.last_filter, '{}'::jsonb), 'updated_at', p.updated_at);
END $$;

-- The caller's own prefs: NULL leaves the current value; an empty favourite clears it. The last filter is the shared cross-filter state.
CREATE OR REPLACE FUNCTION pmo_user_pref_save(p_favourite_dashboard text DEFAULT NULL, p_pmo_role text DEFAULT NULL, p_last_filter jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); p public.pmo_user_prefs%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_pmo_role IS NOT NULL AND p_pmo_role NOT IN ('executive', 'pmo', 'delivery') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/pmo_role', 'invalid', 'executive, pmo or delivery.')));
  END IF;
  IF p_favourite_dashboard IS NOT NULL AND p_favourite_dashboard <> '' AND p_favourite_dashboard !~ '^[a-z0-9][a-z0-9_-]{0,59}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/favourite_dashboard', 'invalid', 'A dashboard key.')));
  END IF;
  IF p_favourite_dashboard IS NOT NULL AND p_favourite_dashboard <> '' AND p_favourite_dashboard NOT IN ('portfolio', 'intelligence', 'project')
    AND NOT EXISTS (SELECT 1 FROM public.pmo_dashboards d WHERE d.key = p_favourite_dashboard AND d.owner_id = me) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/favourite_dashboard', 'invalid', 'A base board or one of my dashboards.')));
  END IF;
  IF p_last_filter IS NOT NULL AND jsonb_typeof(p_last_filter) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/last_filter', 'invalid', 'An object.')));
  END IF;
  INSERT INTO public.pmo_user_prefs (user_id, favourite_dashboard, pmo_role, last_filter)
    VALUES (me, NULLIF(p_favourite_dashboard, ''), p_pmo_role, coalesce(p_last_filter, '{}'::jsonb))
    ON CONFLICT (user_id) DO UPDATE SET
      favourite_dashboard = CASE WHEN p_favourite_dashboard IS NULL THEN pmo_user_prefs.favourite_dashboard ELSE NULLIF(p_favourite_dashboard, '') END,
      pmo_role = coalesce(p_pmo_role, pmo_user_prefs.pmo_role),
      last_filter = coalesce(p_last_filter, pmo_user_prefs.last_filter),
      updated_at = clock_timestamp()
    RETURNING * INTO p;
  PERFORM public.log_audit_write('pmo_dashboard_prefs_update', 'pmo_user_prefs', me::text, NULL,
    jsonb_build_object('favourite_dashboard', p.favourite_dashboard, 'pmo_role', p.pmo_role,
      'last_filter', p.last_filter), NULL);
  RETURN public.pmo_user_prefs_json();
END $$;

-- "My default dashboard": the caller's favourite first; else the board the role map gives for the caller's stored PMO role
-- (default pmo); a mapped dashboard that no longer exists or is not the caller's own is substituted by the first base board.
CREATE OR REPLACE FUNCTION pmo_my_dashboard() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); p public.pmo_user_prefs%ROWTYPE; defs jsonb; role text; board text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.pmo_user_prefs WHERE user_id = me;
  IF p.favourite_dashboard IS NOT NULL THEN
    IF p.favourite_dashboard IN ('portfolio', 'intelligence', 'project') THEN
      RETURN jsonb_build_object('board_key', p.favourite_dashboard, 'source', 'favourite');
    END IF;
    IF EXISTS (SELECT 1 FROM public.pmo_dashboards d WHERE d.key = p.favourite_dashboard AND d.owner_id = me) THEN
      RETURN jsonb_build_object('board_key', p.favourite_dashboard, 'source', 'favourite');
    END IF;
  END IF;
  role := coalesce(p.pmo_role, 'pmo');
  SELECT value INTO defs FROM public.settings WHERE key = 'pmo.dashboard_defaults';
  board := coalesce(defs ->> role, CASE role WHEN 'executive' THEN 'portfolio' WHEN 'delivery' THEN 'project' ELSE 'intelligence' END);
  IF board IN ('portfolio', 'intelligence', 'project') THEN
    RETURN jsonb_build_object('board_key', board, 'source', 'role', 'role', role);
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_dashboards d WHERE d.key = board AND d.owner_id = me) THEN
    RETURN jsonb_build_object('board_key', board, 'source', 'role', 'role', role);
  END IF;
  RETURN jsonb_build_object('board_key', 'portfolio', 'source', 'fallback', 'role', role);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_dashboard_defaults_json()', 'admin_set_pmo_dashboard_defaults(jsonb,text,integer)', 'pmo_cross_filter_boards_json()', 'admin_set_pmo_cross_filter_boards(text[],boolean,text,integer)', 'pmo_user_prefs_json()', 'pmo_user_pref_save(text,text,jsonb)', 'pmo_my_dashboard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_dashboard_defaults_json(), admin_set_pmo_dashboard_defaults(jsonb, text, integer), pmo_cross_filter_boards_json(), admin_set_pmo_cross_filter_boards(text[], boolean, text, integer), pmo_user_prefs_json(), pmo_user_pref_save(text, text, jsonb), pmo_my_dashboard() TO pmis_app;
  END IF;
END $$;
