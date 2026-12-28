-- 12916 INT-13: system.public_url in Settings (env fallback in API), audit-anchor sealed settings.
CREATE TABLE IF NOT EXISTS public.audit_anchor_settings (
  id integer PRIMARY KEY CHECK (id=1), url text, secret_enc text,
  last_test_status text, last_test_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.audit_anchor_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_anchor_settings FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='audit_anchor_settings' AND policyname='audit_anchor_definer') THEN
    CREATE POLICY audit_anchor_definer ON public.audit_anchor_settings TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.system_public_url_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  SELECT value #>> '{}' INTO v FROM public.settings WHERE key='system.public_url';
  RETURN jsonb_build_object('public_url', v,
    'redirects', CASE WHEN v IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(
      jsonb_build_object('provider','oidc','url', v || '/api/v1/auth/oidc/callback'),
      jsonb_build_object('provider','calendar','url', v || '/api/v1/calendar/webhook'),
      jsonb_build_object('provider','slack','url', v || '/api/v1/integrations/slack/events'),
      jsonb_build_object('provider','itsm','url', v || '/api/v1/settings/integrations/connections/itsm/servicenow/webhook')) END,
    'anchor', (SELECT jsonb_build_object('configured', url IS NOT NULL,
      'last_test_status', last_test_status, 'last_test_at', last_test_at)
      FROM public.audit_anchor_settings WHERE id=1));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_public_url(p_url text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := rtrim(btrim(coalesce(p_url,'')), '/'); v_before jsonb;
BEGIN
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'system admin required' USING ERRCODE='insufficient_privilege'; END IF;
  IF v !~ '^https://[^/\s]+$' THEN RAISE EXCEPTION 'https origin required' USING ERRCODE='check_violation'; END IF;
  IF char_length(btrim(coalesce(p_reason,''))) < 3 THEN RAISE EXCEPTION 'reason required' USING ERRCODE='check_violation'; END IF;
  SELECT value INTO v_before FROM public.settings WHERE key='system.public_url';
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('system.public_url', to_jsonb(v), 'Public address (INT-13); env is fallback only.', now())
  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now();
  PERFORM public.ext_audit('public_url_update','setting','system.public_url', v_before, to_jsonb(v), btrim(p_reason));
  RETURN public.system_public_url_json();
END $$;
