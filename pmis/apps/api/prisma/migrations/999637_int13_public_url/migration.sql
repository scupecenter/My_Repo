-- 999637 INT-13: system.public_url in Settings (env fallback in API), audit-anchor sealed settings.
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
DROP FUNCTION IF EXISTS public.admin_set_public_url(text, text);
-- INT-13: declared once in the registry; writes go through admin_save_setting.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings_registry
    (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
    ('system.public_url','system','text','""'::jsonb,'admin_save_setting','/settings/data/system-values','Public address used in mail and share links; empty falls back to the server value.','999637 INT-13',now(),ARRAY['global'],'{"max_length":300}'::jsonb,'{"control":"text","section":"data/system-values","label_en":"Public address","label_ar":"العنوان العام","order":10}'::jsonb,'{"reason_required":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/settings/data/system-values","en":"System values","ar":"قيم النظام"}]'::jsonb)
  ON CONFLICT (key) DO NOTHING;
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['system_public_url_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
