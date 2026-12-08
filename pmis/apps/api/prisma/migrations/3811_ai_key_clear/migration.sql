-- 3811: clear a provider key (AI integration, Settings > AI). Additive: no new table, no new permission key, no role change, no
-- new grant. A provider key could be replaced but never removed; an admin now clears it with a reason, step-up and an audit row
-- (no value in the audit, there is none left to show). The row stays (ai_provider.key_enc may now be NULL) so the table needs no
-- DELETE grant; "has a key" means key_enc IS NOT NULL. ai_key_enc already returns NULL for a cleared key, so a call goes on
-- without a bearer token, as it does for a local provider that never had one.
ALTER TABLE ai_provider ALTER COLUMN key_enc DROP NOT NULL;

CREATE OR REPLACE FUNCTION ai_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.ai_cfg(); adm boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('ai', 'edit');
  IF NOT adm THEN RETURN jsonb_build_object('enabled', (c ->> 'access') <> 'off', 'access', c -> 'access', 'features', c -> 'features', 'can_edit', false); END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ai.config';
  RETURN c || jsonb_build_object(
    'enabled', (c ->> 'access') <> 'off',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ai.config'),
    'can_edit', public.app_actor_region_filter('ai', 'edit') IS NULL,
    'has_key', jsonb_build_object(
      'local', EXISTS (SELECT 1 FROM public.ai_provider WHERE provider = 'local' AND key_enc IS NOT NULL),
      'external', EXISTS (SELECT 1 FROM public.ai_provider WHERE provider = 'external' AND key_enc IS NOT NULL)),
    'usage', jsonb_build_object(
      'today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now())),
      'mine_today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = public.app_actor())));
END $$;

CREATE OR REPLACE FUNCTION admin_clear_ai_key(p_provider text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_provider WHERE provider = p_provider AND key_enc IS NOT NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This provider has no key to clear.'));
  END IF;
  UPDATE public.ai_provider SET key_enc = NULL, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE provider = p_provider;
  PERFORM public.log_audit_write('ai_key_clear', 'setting', 'ai.config', NULL, jsonb_build_object('provider', p_provider, 'has_key', false), btrim(p_reason));
  RETURN public.ai_state();
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_clear_ai_key(text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_clear_ai_key(text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_clear_ai_key(text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_clear_ai_key(text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_key_clear_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'doors', jsonb_build_array('admin_clear_ai_key'), 'column', 'ai_provider.key_enc now nullable'),
        'Clear a provider key (migration 3811). No new table, key or grant.');
