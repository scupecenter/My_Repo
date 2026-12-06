-- 8036: identity census. Extends access transparency (0899); no second access-review module.
-- Unified read-only inventory of people in every status, guests, break-glass accounts, API service tokens and
-- support grants, with dormancy and a permission summary. Guarded setting security.identity_census:
-- census and export are off by default; System Admin only; setting changes and exports need a reason,
-- the API step-up and If-Match for setting changes, and are audited. No secret material is returned.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON users, guest_accounts, api_tokens, delegations, delegation_grants, groups, group_members,
  user_role_assignments, roles, user_role_assignment_profiles, permission_profiles, user_sessions, auth_passkey
  TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.identity_census',
        '{"enabled": false, "export_enabled": false, "dormancy_days": 90, "include_guests": true, "include_service_identities": true, "include_support_grants": true, "max_rows": 500}'::jsonb,
        'Identity census (8036): unified identity inventory, dormancy and audited export. Changed only through admin_set_identity_census.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_identity_census ON settings;
DROP TRIGGER IF EXISTS b_settings_identity_census_update ON settings;
DROP TRIGGER IF EXISTS b_settings_identity_census_delete ON settings;
CREATE TRIGGER b_settings_identity_census BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.identity_census') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_identity_census_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.identity_census' OR NEW.key = 'security.identity_census') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_identity_census_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.identity_census') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION identity_census_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.identity_census';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'export_enabled', coalesce((v ->> 'export_enabled')::boolean, false),
    'dormancy_days', least(greatest(coalesce(nullif(v ->> 'dormancy_days', '')::integer, 90), 7), 365),
    'include_guests', coalesce((v ->> 'include_guests')::boolean, true),
    'include_service_identities', coalesce((v ->> 'include_service_identities')::boolean, true),
    'include_support_grants', coalesce((v ->> 'include_support_grants')::boolean, true),
    'max_rows', least(greatest(coalesce(nullif(v ->> 'max_rows', '')::integer, 500), 50), 5000));
EXCEPTION WHEN invalid_text_representation THEN
  RETURN '{"enabled": false, "export_enabled": false, "dormancy_days": 90, "include_guests": true, "include_service_identities": true, "include_support_grants": true, "max_rows": 500}'::jsonb;
END $$;

CREATE OR REPLACE FUNCTION identity_census_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the identity census setting.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.identity_census';
  RETURN public.identity_census_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.identity_census'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_identity_census(p_cfg jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before_cfg jsonb; next_cfg jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the identity census.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN
    PERFORM public.wfe_err1('/cfg', 'invalid', 'A settings object is required.');
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_cfg) LOOP
    IF k NOT IN ('enabled','export_enabled','dormancy_days','include_guests','include_service_identities','include_support_grants','max_rows') THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'Unknown identity census setting.');
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['enabled','export_enabled','include_guests','include_service_identities','include_support_grants'] LOOP
    IF jsonb_typeof(p_cfg -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'A boolean is required.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_cfg -> 'dormancy_days') IS DISTINCT FROM 'number'
     OR (p_cfg ->> 'dormancy_days')::integer NOT BETWEEN 7 AND 365 THEN
    PERFORM public.wfe_err1('/dormancy_days', 'invalid', 'Dormancy days must be 7 to 365.');
  END IF;
  IF jsonb_typeof(p_cfg -> 'max_rows') IS DISTINCT FROM 'number'
     OR (p_cfg ->> 'max_rows')::integer NOT BETWEEN 50 AND 5000 THEN
    PERFORM public.wfe_err1('/max_rows', 'invalid', 'Max rows must be 50 to 5000.');
  END IF;
  next_cfg := jsonb_build_object(
    'enabled', (p_cfg ->> 'enabled')::boolean,
    'export_enabled', (p_cfg ->> 'export_enabled')::boolean,
    'dormancy_days', (p_cfg ->> 'dormancy_days')::integer,
    'include_guests', (p_cfg ->> 'include_guests')::boolean,
    'include_service_identities', (p_cfg ->> 'include_service_identities')::boolean,
    'include_support_grants', (p_cfg ->> 'include_support_grants')::boolean,
    'max_rows', (p_cfg ->> 'max_rows')::integer);
  INSERT INTO settings (key, value, description, updated_at)
  VALUES ('security.identity_census', next_cfg,
          'Identity census (8036): unified identity inventory, dormancy and audited export. Changed only through admin_set_identity_census.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.identity_census' FOR UPDATE;
  cur := public.identity_census_settings_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.identity_census_cfg();
  IF before_cfg = next_cfg THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the identity census setting in force.'));
  END IF;
  UPDATE public.settings SET value = next_cfg, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.identity_census';
  PERFORM public.log_audit_write('identity_census_update', 'setting', 'security.identity_census',
    before_cfg, next_cfg, btrim(p_reason));
  RETURN public.identity_census_settings_state();
END $$;

CREATE OR REPLACE FUNCTION identity_census(p_status text DEFAULT NULL, p_kind text DEFAULT NULL,
  p_dormant_only boolean DEFAULT false, p_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.identity_census_cfg(); lim integer; result jsonb;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the identity census.'));
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The identity census is off in Settings.'));
  END IF;
  IF p_kind IS NOT NULL AND p_kind NOT IN ('person','guest','break_glass','service_token','support_grant') THEN
    PERFORM public.wfe_err1('/kind', 'invalid', 'Unknown identity kind.');
  END IF;
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'max_rows')::integer), 1), (cfg ->> 'max_rows')::integer);
  WITH people AS (
    SELECT u.id::text AS id,
      CASE WHEN u.is_break_glass THEN 'break_glass' WHEN g.user_id IS NOT NULL THEN 'guest' ELSE 'person' END AS kind,
      u.display_name AS name, u.email, u.employee_id, u.status::text AS status,
      u.created_at, u.last_login_at AS last_seen_at,
      (u.status = 'active' AND coalesce(u.last_login_at, u.created_at) < now() - make_interval(days => (cfg ->> 'dormancy_days')::integer)) AS dormant,
      jsonb_build_object(
        'system_admin', public.app_user_is_system_admin(u.id),
        'roles', coalesce((SELECT jsonb_agg(DISTINCT ro.code) FROM public.user_role_assignments a JOIN public.roles ro ON ro.id = a.role_id
                            WHERE a.user_id = u.id AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb),
        'groups', coalesce((SELECT jsonb_agg(DISTINCT gr.name) FROM public.group_members gm JOIN public.groups gr ON gr.id = gm.group_id
                             WHERE gm.user_id = u.id AND gr.is_active), '[]'::jsonb),
        'profiles', coalesce((SELECT jsonb_agg(DISTINCT pp.name) FROM public.user_role_assignments a
                               JOIN public.user_role_assignment_profiles ap ON ap.assignment_id = a.id
                               JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                               WHERE a.user_id = u.id AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb),
        'permission_count', CASE WHEN u.status = 'active' THEN (SELECT count(*) FROM public.app_resolve_permissions(u.id)) ELSE 0 END,
        'modules', CASE WHEN u.status = 'active' THEN coalesce((SELECT jsonb_agg(DISTINCT r.module_key) FROM public.app_resolve_permissions(u.id) r), '[]'::jsonb) ELSE '[]'::jsonb END,
        'actions', CASE WHEN u.status = 'active' THEN coalesce((SELECT jsonb_agg(DISTINCT r.action::text) FROM public.app_resolve_permissions(u.id) r), '[]'::jsonb) ELSE '[]'::jsonb END,
        'delegations', (SELECT count(*) FROM public.delegations d WHERE d.target_user_id = u.id AND NOT d.revoked
                          AND d.valid_from <= now() AND (d.valid_to IS NULL OR d.valid_to > now()))) AS permissions,
      jsonb_build_object(
        'active_sessions', (SELECT count(*) FROM public.user_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > now()),
        'passkeys', (SELECT count(*) FROM public.auth_passkey pk WHERE pk.user_id = u.id AND pk.revoked_at IS NULL),
        'api_tokens', (SELECT count(*) FROM public.api_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL AND t.expires_at > now()),
        'guest_expires_at', g.expires_at, 'deleted_at', u.deleted_at, 'purged_at', u.purged_at) AS detail
    FROM public.users u LEFT JOIN public.guest_accounts g ON g.user_id = u.id
    WHERE (cfg ->> 'include_guests')::boolean OR g.user_id IS NULL
  ), services AS (
    SELECT t.id::text, 'service_token' AS kind, t.name, u.email, u.employee_id,
      CASE WHEN t.revoked_at IS NOT NULL THEN 'revoked' WHEN t.expires_at <= now() THEN 'expired' ELSE 'active' END AS status,
      t.created_at, t.last_used_at AS last_seen_at,
      (t.revoked_at IS NULL AND t.expires_at > now()
        AND coalesce(t.last_used_at, t.created_at) < now() - make_interval(days => (cfg ->> 'dormancy_days')::integer)) AS dormant,
      jsonb_build_object('system_admin', false, 'roles', '[]'::jsonb, 'groups', '[]'::jsonb, 'profiles', '[]'::jsonb,
        'permission_count', cardinality(t.scopes), 'modules', to_jsonb(t.scopes), 'actions', '[]'::jsonb, 'delegations', 0) AS permissions,
      jsonb_build_object('owner', public.wfe_user_ref(t.user_id), 'prefix', t.prefix, 'expires_at', t.expires_at,
        'revoked_at', t.revoked_at) AS detail
    FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
    WHERE (cfg ->> 'include_service_identities')::boolean
  ), support AS (
    SELECT d.id::text, 'support_grant' AS kind,
      coalesce(u.display_name, 'Support grant') AS name, u.email, u.employee_id,
      CASE WHEN d.revoked THEN 'revoked' WHEN d.valid_to IS NOT NULL AND d.valid_to <= now() THEN 'expired'
           WHEN d.valid_from > now() THEN 'scheduled' ELSE 'active' END AS status,
      d.created_at, NULL::timestamptz AS last_seen_at, false AS dormant,
      jsonb_build_object('system_admin', false, 'roles', '[]'::jsonb, 'groups', '[]'::jsonb, 'profiles', '[]'::jsonb,
        'permission_count', CASE WHEN d.is_full THEN 1 ELSE (SELECT count(*) FROM public.delegation_grants dg WHERE dg.delegation_id = d.id) END,
        'modules', CASE WHEN d.is_full THEN '["*"]'::jsonb ELSE coalesce((SELECT jsonb_agg(DISTINCT dg.module_key) FROM public.delegation_grants dg WHERE dg.delegation_id = d.id), '[]'::jsonb) END,
        'actions', CASE WHEN d.is_full THEN '["*"]'::jsonb ELSE coalesce((SELECT jsonb_agg(DISTINCT dg.action::text) FROM public.delegation_grants dg WHERE dg.delegation_id = d.id), '[]'::jsonb) END,
        'delegations', 1) AS permissions,
      jsonb_build_object('grantor', public.wfe_user_ref(d.from_user_id), 'target', public.wfe_user_ref(d.target_user_id),
        'valid_from', d.valid_from, 'valid_to', d.valid_to, 'revoked_at', d.revoked_at) AS detail
    FROM public.delegations d LEFT JOIN public.users u ON u.id = d.target_user_id
    WHERE (cfg ->> 'include_support_grants')::boolean AND d.reason LIKE '[support-access] %'
  ), unified AS (
    SELECT * FROM people UNION ALL SELECT * FROM services UNION ALL SELECT * FROM support
  ), filtered AS (
    SELECT * FROM unified
    WHERE (p_status IS NULL OR status = p_status)
      AND (p_kind IS NULL OR kind = p_kind)
      AND (NOT coalesce(p_dormant_only, false) OR dormant)
  )
  SELECT jsonb_build_object(
    'generated_at', now(), 'dormancy_days', (cfg ->> 'dormancy_days')::integer,
    'totals', jsonb_build_object(
      'all', (SELECT count(*) FROM unified),
      'filtered', (SELECT count(*) FROM filtered),
      'dormant', (SELECT count(*) FROM unified WHERE dormant),
      'by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM unified GROUP BY status) s), '{}'::jsonb),
      'by_kind', coalesce((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*) n FROM unified GROUP BY kind) s), '{}'::jsonb)),
    'identities', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.kind, x.name) FROM (
        SELECT id, kind, name, email, employee_id, status, created_at, last_seen_at, dormant, permissions, detail
        FROM filtered ORDER BY kind, name LIMIT lim) x), '[]'::jsonb))
  INTO result;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION identity_census_export(p_reason text, p_format text DEFAULT 'json') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.identity_census_cfg(); result jsonb;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin exports the identity census.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_format NOT IN ('json','csv') THEN
    PERFORM public.wfe_err1('/format', 'invalid', 'Format must be json or csv.');
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'export_enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Identity census export is off in Settings.'));
  END IF;
  result := public.identity_census(NULL, NULL, false, (cfg ->> 'max_rows')::integer);
  PERFORM public.log_audit_write('identity_census_export', 'setting', 'security.identity_census',
    NULL, jsonb_build_object('format', p_format, 'rows', jsonb_array_length(result -> 'identities'),
      'totals', result -> 'totals'), btrim(p_reason));
  RETURN result || jsonb_build_object('export_format', p_format, 'exported_by', public.wfe_user_ref(public.app_actor()));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'identity_census_cfg()', 'identity_census_settings_state()', 'admin_set_identity_census(jsonb,text,integer)',
    'identity_census(text,text,boolean,integer)', 'identity_census_export(text,text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION identity_census_settings_state(), admin_set_identity_census(jsonb, text, integer),
      identity_census(text, text, boolean, integer), identity_census_export(text, text) TO pmis_app;
    REVOKE ALL ON FUNCTION identity_census_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('identity_census_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.identity_census', 'enabled', false, 'export_enabled', false,
          'read', jsonb_build_array('identity_census', 'identity_census_settings_state'),
          'write', jsonb_build_array('admin_set_identity_census', 'identity_census_export')),
        'migration 8036');
