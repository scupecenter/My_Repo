-- 0903_presence_sharing: opt-in online presence, visible to specified roles only (Settings > Security > Presence), off by default.
-- Mirror: db/sql/903_presence_sharing.sql (kept identical to prisma/migrations/0903_presence_sharing/migration.sql).
--
-- WHAT THIS ADDS. A person may share their online status (online / idle, nothing else — no location, no IP, no screen) with
-- colleagues whose role a System Admin listed. Everything is off by default: nobody shares, and the door is disabled.
--
--   1. users.presence_share: the person's own opt-in (default false). Set only by the person through me_set_presence
--      (audited presence_share_update). Never set by an admin: sharing is the person's choice.
--   2. security.presence = {enabled: false, visible_to_roles: []}: the guarded setting (role codes). Changed only through
--      admin_set_presence (System Admin, reason, If-Match, change-only, audited presence_settings_update).
--   3. presence_online(): the shared list. Empty while disabled; only a System Admin or a user holding an active
--      assignment of a listed role sees rows; only users who opted in and hold a live session appear, with their name,
--      employee id and online/idle status (the 5-minute activity threshold of Online now).

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT, UPDATE ON users TO pmis_definer;
GRANT SELECT ON roles, user_role_assignments, user_sessions TO pmis_definer;

ALTER TABLE users ADD COLUMN presence_share boolean NOT NULL DEFAULT false;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.presence', '{"enabled": false, "visible_to_roles": []}'::jsonb,
        'N-103 (0903): shared online presence (door and the roles that may see it). Changed only through admin_set_presence.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_presence ON settings;
DROP TRIGGER IF EXISTS b_settings_presence_update ON settings;
DROP TRIGGER IF EXISTS b_settings_presence_delete ON settings;
CREATE TRIGGER b_settings_presence BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.presence') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_presence_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.presence' OR NEW.key = 'security.presence') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_presence_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.presence') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION presence_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; codes text[];
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'presence_cfg: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'security.presence';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  SELECT coalesce(array_agg(DISTINCT c), ARRAY[]::text[]) INTO codes
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v -> 'visible_to_roles') = 'array' THEN v -> 'visible_to_roles' ELSE '[]'::jsonb END) c
  WHERE EXISTS (SELECT 1 FROM public.roles r WHERE r.code = c);
  RETURN jsonb_build_object('enabled', coalesce((v ->> 'enabled')::boolean, false), 'visible_to_roles', to_jsonb(codes));
END $$;

CREATE OR REPLACE FUNCTION presence_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the presence setting.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.presence';
  RETURN jsonb_build_object(
    'enabled', public.presence_cfg() -> 'enabled',
    'visible_to_roles', public.presence_cfg() -> 'visible_to_roles',
    'known_roles', coalesce((SELECT jsonb_agg(jsonb_build_object('code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar) ORDER BY r.code) FROM public.roles r), '[]'::jsonb),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.presence'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_presence(p_enabled boolean, p_visible_to_roles text[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before_cfg jsonb; codes text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the presence setting.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_visible_to_roles IS NULL THEN p_visible_to_roles := ARRAY[]::text[]; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_visible_to_roles) c WHERE NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = c)) THEN
    PERFORM public.wfe_err1('/visible_to_roles', 'invalid', 'Every entry is the code of a role.');
  END IF;
  SELECT coalesce(array_agg(DISTINCT c ORDER BY c), ARRAY[]::text[]) INTO codes FROM unnest(p_visible_to_roles) c;
  INSERT INTO settings (key, value, description, updated_at)
  VALUES ('security.presence', '{"enabled": false, "visible_to_roles": []}'::jsonb,
          'N-103 (0903): shared online presence (door and the roles that may see it). Changed only through admin_set_presence.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.presence' FOR UPDATE;
  cur := public.presence_settings_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.presence_cfg();
  IF before_cfg = jsonb_build_object('enabled', coalesce(p_enabled, false), 'visible_to_roles', to_jsonb(codes)) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the presence setting in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('enabled', coalesce(p_enabled, false), 'visible_to_roles', to_jsonb(codes)),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.presence';
  PERFORM public.log_audit_write('presence_settings_update', 'setting', 'security.presence',
    before_cfg, public.presence_cfg(), btrim(p_reason));
  RETURN public.presence_settings_state();
END $$;

CREATE OR REPLACE FUNCTION me_presence() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); share boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT u.presence_share INTO share FROM public.users u WHERE u.id = actor;
  RETURN jsonb_build_object('share', coalesce(share, false), 'enabled', public.presence_cfg() -> 'enabled');
END $$;

CREATE OR REPLACE FUNCTION me_set_presence(p_share boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); before_share boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT u.presence_share INTO before_share FROM public.users u WHERE u.id = actor FOR UPDATE;
  IF before_share IS NOT DISTINCT FROM coalesce(p_share, false) THEN RETURN public.me_presence(); END IF;
  UPDATE public.users SET presence_share = coalesce(p_share, false) WHERE id = actor;
  PERFORM public.log_audit_write('presence_share_update', 'user', actor::text,
    jsonb_build_object('presence_share', before_share), jsonb_build_object('presence_share', coalesce(p_share, false)),
    CASE WHEN coalesce(p_share, false) THEN 'Opted in to shared online presence' ELSE 'Opted out of shared online presence' END);
  RETURN public.me_presence();
END $$;

CREATE OR REPLACE FUNCTION presence_online() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.presence_cfg(); allowed boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled', false, 'users', '[]'::jsonb);
  END IF;
  allowed := coalesce(public.app_actor_is_system_admin(), false)
    OR EXISTS (SELECT 1 FROM public.user_role_assignments ua JOIN public.roles r ON r.id = ua.role_id
               WHERE ua.user_id = actor AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
                 AND r.code = ANY (ARRAY(SELECT jsonb_array_elements_text(cfg -> 'visible_to_roles'))));
  IF NOT allowed THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Your role does not see shared presence.'));
  END IF;
  RETURN jsonb_build_object(
    'enabled', true,
    'users', coalesce((
      SELECT jsonb_agg(jsonb_build_object('user', public.wfe_user_ref(x.user_id), 'status', x.status) ORDER BY x.status, x.display_name)
      FROM (SELECT u.id AS user_id, u.display_name,
                   CASE WHEN max(s.last_activity_at) > now() - interval '5 minutes' THEN 'online' ELSE 'idle' END AS status
            FROM public.users u JOIN public.user_sessions s ON s.user_id = u.id
            WHERE u.presence_share AND u.status = 'active' AND s.revoked_at IS NULL AND s.expires_at > now()
              AND s.last_activity_at > now() - interval '8 hours'
            GROUP BY u.id, u.display_name) x), '[]'::jsonb));
END $$;

DO $$
BEGIN
  ALTER FUNCTION presence_cfg() OWNER TO pmis_definer;
  ALTER FUNCTION presence_settings_state() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_presence(boolean, text[], text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION me_presence() OWNER TO pmis_definer;
  ALTER FUNCTION me_set_presence(boolean) OWNER TO pmis_definer;
  ALTER FUNCTION presence_online() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION presence_cfg(), presence_settings_state(), admin_set_presence(boolean, text[], text, integer),
    me_presence(), me_set_presence(boolean), presence_online() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION presence_cfg(), presence_settings_state(), admin_set_presence(boolean, text[], text, integer),
    me_presence(), me_set_presence(boolean), presence_online() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION presence_cfg(), presence_settings_state(), admin_set_presence(boolean, text[], text, integer),
      me_presence(), me_set_presence(boolean), presence_online() TO pmis_app;
  END IF;
END $$;
