-- 12743_ai_delete_config: delete the complete AI configuration from the screen
-- (packages 13/38). Mirror: apps/api/prisma/migrations/12743_ai_delete_config/migration.sql
-- Removes provider keys + embeddings keys and resets ai.config to access OFF with
-- empty providers; ai_calls audit history stays. Admin + reason, audited, no secret
-- value ever in the audit row.
CREATE OR REPLACE FUNCTION public.admin_delete_ai_config(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; had_key boolean := false;
BEGIN
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT value INTO cfg FROM public.settings WHERE key = 'ai.config';
  BEGIN
    DELETE FROM public.ai_provider;
    had_key := FOUND;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  BEGIN
    DELETE FROM public.ai_embeddings_key;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  UPDATE public.settings
     SET value = jsonb_build_object(
       'access', 'off', 'provider', 'local', 'external_allowed', false, 'fallback', false,
       'providers', jsonb_build_object(
         'local', jsonb_build_object('endpoint_url', '', 'models', '[]'::jsonb, 'default_model', '', 'timeout_ms', 30000),
         'external', jsonb_build_object('endpoint_url', '', 'models', '[]'::jsonb, 'default_model', '', 'timeout_ms', 30000)),
       'features', '{}'::jsonb, 'per_user_daily', 50, 'global_daily', 500,
       'keep_text', false, 'redact', '[]'::jsonb, 'retention_days', 365),
         version = version + 1, updated_at = now(), updated_by = public.app_actor()
   WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_config_delete', 'ai_config', 'ai.config',
    jsonb_build_object('access', coalesce(cfg ->> 'access', 'off')),
    jsonb_build_object('deleted', true, 'access', 'off', 'keys_deleted', had_key),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'access', 'off');
END $$;

DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.admin_delete_ai_config(text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_delete_ai_config(text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_delete_ai_config(text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_delete_ai_config(text) TO pmis_app';
  END IF;
END $$;
