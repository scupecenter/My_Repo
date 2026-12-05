-- 3812: AI "test connection" (Settings > AI). Additive: no new table, no new permission key, no role change, no new grant on a
-- table. An admin can send one fixed test message to a provider before switching AI on. The call itself is made by the API (the
-- same client and endpoint rules as a real call, no company data in it); this door only records that the test was run and its
-- outcome, so it is in the audit trail. It does not need the mode to be on and writes no ai_calls row.
CREATE OR REPLACE FUNCTION admin_ai_test_audit(p_provider text, p_ok boolean, p_error text, p_ms integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  PERFORM public.log_audit_write('ai_connection_test', 'setting', 'ai.config', NULL,
    jsonb_build_object('provider', p_provider, 'ok', coalesce(p_ok, false), 'error', left(coalesce(p_error, ''), 200), 'ms', greatest(coalesce(p_ms, 0), 0)), 'AI connection test');
  RETURN jsonb_build_object('ok', coalesce(p_ok, false));
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_ai_test_audit(text, boolean, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_ai_test_audit(text, boolean, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_ai_test_audit(text, boolean, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_ai_test_audit(text, boolean, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_test_connection_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'doors', jsonb_build_array('admin_ai_test_audit')),
        'AI test connection audit door (migration 3812). No new table, key or grant.');
