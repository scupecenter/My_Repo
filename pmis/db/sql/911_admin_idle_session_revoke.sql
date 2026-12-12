-- 0911: a shorter, configurable idle sign-out for System Admins, and sessions revoked when an administrator resets a
-- user's two-factor (S-9 of the security review; part of the security section).
--
-- WHAT THIS ADDS.
--   1. A new operational limit session.admin_idle_minutes (group sessions, unit minutes, default 480 = the 8 hours of
--      session.idle_hours, min 5, max 480), patched into ops_limits_catalogue() (the 0592 anchor pattern). It is edited in
--      Settings > Security > Limits like every other limit (System Admin, reason, If-Match, audited). The default keeps
--      today's behaviour exactly: nothing changes until an administrator chooses a shorter value (the review suggests 30).
--   2. session_idle_interval(p_user): the idle limit of one account as an interval: session.admin_idle_minutes for an
--      active System Admin, session.idle_hours for everyone else. The absolute limit (session.absolute_hours) is one for
--      all and is untouched.
--   3. The three idle checks read it instead of the one-size limit: auth_self_session_ok (the session guard),
--      sec_log_session_expired (the expiry log, so its idle/absolute label stays true) and the API session load
--      (session.service, in code). Each is patched in place; nothing else in them changes.
--   4. The 2FA reset revoke itself is in the API (users.service resetTwoFactor calls sessions.revokeAll with reason
--      two_factor_reset): an administrator resetting a user's two-factor signs that user out everywhere, so a session a
--      thief still holds dies with the reset. Password change already revokes other sessions; self "sign out everywhere"
--      already exists (my sessions).
-- Mirror: db/sql/911_admin_idle_session_revoke.sql (kept identical to prisma/migrations/0911_admin_idle_session_revoke/migration.sql).
SELECT set_config('app.region_ids', '*', true);

-- 1. the catalogue gains the limit (0592 anchor pattern)
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''session.admin_idle_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 480, ''min'', 5, ''max'', 480),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('session.admin_idle_minutes' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

-- 2. the per-account idle interval
CREATE OR REPLACE FUNCTION session_idle_interval(p_user uuid) RETURNS interval
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN coalesce(public.app_user_is_system_admin(p_user), false)
              THEN make_interval(mins => public.ops_limit('session.admin_idle_minutes'))
              ELSE make_interval(hours => public.ops_limit('session.idle_hours')) END
$$;

-- 3. the two database idle checks read it (in place; only the interval expression changes)
DO $$
DECLARE f text; d text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.auth_self_session_ok(uuid,uuid,boolean)', 'public.sec_log_session_expired(uuid)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position('session_idle_interval' IN d) = 0 THEN
      IF position('make_interval(hours => public.ops_limit(''session.idle_hours''))' IN d) = 0 THEN
        RAISE EXCEPTION '%: the idle limit anchor was not found', f;
      END IF;
      EXECUTE replace(d, 'make_interval(hours => public.ops_limit(''session.idle_hours''))', 'public.session_idle_interval(s.user_id)');
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['session_idle_interval(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    GRANT EXECUTE ON FUNCTION session_idle_interval(uuid) TO pmis_identity_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION session_idle_interval(uuid) TO pmis_app; -- the session load query (as pmis_app) reads it before any actor exists, like ops_limit(); it reveals one number
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('admin_idle_session_revoke_applied', 'workflow', NULL,
        jsonb_build_object('limit', 'session.admin_idle_minutes', 'default', 480, 'min', 5, 'max', 480,
          'idle_fn', 'session_idle_interval', 'revoke', 'two_factor_reset'),
        'S-9 (0911): a shorter configurable idle sign-out for System Admins (default keeps 8 hours), and sessions revoked when an administrator resets a user''s two-factor.');
