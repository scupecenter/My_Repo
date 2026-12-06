-- 0905: view-as (N-092, view-as part; part of the security section). A System Admin views the workspace exactly as another
-- user sees it: read-only, everything audited.
--
-- WHY. Support and access questions are answered fastest by seeing the other person's workspace. The view is strictly
-- read-only: while it is on, the API answers only safe methods (the two view-as routes and signing out excepted), so no
-- write can ever land under the other person's name.
--
-- WHAT THIS ADDS. Two columns on user_sessions (no new table): view_as_user_id and view_as_started_at, set only by the two
-- functions below; a BEFORE UPDATE trigger refuses any other change of them.
--   1. viewas_start(p_session_id, p_target, p_reason): System Admin only, the session must be the caller's own, the target an
--      active user other than the caller, reason of 3+ characters; one audit row viewas_start with the target and the reason.
--      While the column is set, the API begins each request transaction with the target as the acting user, so every read
--      follows the target's own rights and regions, and refuses every write with 403 view_as_read_only. The step-up is
--      enforced by the API (POST /settings/view-as/start). The API keeps the admin as the acting user for the two
--      view-as routes themselves, so start and end always name the admin.
--   2. viewas_end(p_session_id): the caller's own session with a view-as in force; clears the columns; one audit row
--      viewas_end. Ending when none is in force is 409 invalid_transition.
-- Attribution: the start and end rows name the admin; every audit row in between carries the session id (0.10.0), which
-- names the view-as in force. No permission change: the target's rights are never altered, only borrowed for reads.
ALTER TABLE user_sessions ADD COLUMN view_as_user_id uuid NULL REFERENCES users(id);
ALTER TABLE user_sessions ADD COLUMN view_as_started_at timestamptz NULL;
COMMENT ON COLUMN user_sessions.view_as_user_id IS 'N-092 (0905): the user whose perspective this session views (read-only). Set only by viewas_start/viewas_end.';
COMMENT ON COLUMN user_sessions.view_as_started_at IS 'N-092 (0905): when the view-as started.';

CREATE OR REPLACE FUNCTION user_sessions_guard_viewas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.view_as_user_id IS NOT DISTINCT FROM OLD.view_as_user_id AND NEW.view_as_started_at IS NOT DISTINCT FROM OLD.view_as_started_at THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.viewas_write', true) = '1' THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'the view-as columns change only through viewas_start and viewas_end' USING ERRCODE = 'raise_exception';
END $$;

DROP TRIGGER IF EXISTS b_user_sessions_viewas ON user_sessions;
CREATE TRIGGER b_user_sessions_viewas BEFORE UPDATE ON user_sessions FOR EACH ROW EXECUTE FUNCTION user_sessions_guard_viewas();

CREATE OR REPLACE FUNCTION viewas_start(p_session_id uuid, p_target uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); t public.users%ROWTYPE; n integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin starts a view-as.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_target IS NULL OR p_target = actor THEN PERFORM public.wfe_err1('/user_id', 'invalid', 'Choose another user to view as.'); END IF;
  SELECT * INTO t FROM public.users WHERE id = p_target;
  IF NOT FOUND OR t.deleted_at IS NOT NULL OR t.status <> 'active' THEN PERFORM public.wfe_err1('/user_id', 'not_active', 'Only an active user can be viewed as.'); END IF;
  PERFORM 1 FROM public.user_sessions WHERE id = p_session_id AND user_id = actor AND revoked_at IS NULL AND expires_at > clock_timestamp() AND view_as_user_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.user_sessions WHERE id = p_session_id AND user_id = actor AND view_as_user_id IS NOT NULL) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A view-as is already in force on this session; end it first.'));
    END IF;
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only your own live session can view as someone.'));
  END IF;
  PERFORM set_config('app.viewas_write', '1', true);
  UPDATE public.user_sessions SET view_as_user_id = p_target, view_as_started_at = clock_timestamp() WHERE id = p_session_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('viewas_start', 'user', p_target::text,
    'null'::jsonb,
    jsonb_build_object('user', public.wfe_user_ref(p_target), 'started_at', to_jsonb(clock_timestamp()), 'session_id', to_jsonb(p_session_id)),
    btrim(p_reason));
  RETURN jsonb_build_object('active', true, 'user', public.wfe_user_ref(p_target), 'started_at', to_jsonb(clock_timestamp()));
END $$;

CREATE OR REPLACE FUNCTION viewas_end(p_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); prev uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT view_as_user_id INTO prev FROM public.user_sessions
   WHERE id = p_session_id AND user_id = actor AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only your own live session can end a view-as.')); END IF;
  IF prev IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'No view-as is in force.')); END IF;
  PERFORM set_config('app.viewas_write', '1', true);
  UPDATE public.user_sessions SET view_as_user_id = NULL, view_as_started_at = NULL WHERE id = p_session_id;
  PERFORM public.log_audit_write('viewas_end', 'user', prev::text,
    jsonb_build_object('user', public.wfe_user_ref(prev), 'session_id', to_jsonb(p_session_id)), 'null'::jsonb, NULL);
  RETURN jsonb_build_object('active', false, 'user', 'null'::jsonb, 'started_at', 'null'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['user_sessions_guard_viewas()', 'viewas_start(uuid,uuid,text)', 'viewas_end(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION viewas_start(uuid, uuid, text), viewas_end(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION user_sessions_guard_viewas() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('viewas_applied', 'workflow', NULL,
        jsonb_build_object('columns', jsonb_build_array('user_sessions.view_as_user_id', 'user_sessions.view_as_started_at'),
          'write', jsonb_build_array('viewas_start', 'viewas_end'), 'audit', jsonb_build_array('viewas_start', 'viewas_end')),
        'N-092 (0905): view-as: a System Admin views the workspace as another user sees it, read-only, every start and end audited.');
