-- 202612311811_con09_mail_oauth2 (CON-09): Microsoft 365 / Google mail OAuth2.
-- auth_method password|oauth2|none, tenant/client/mailbox and the private CA
-- live in the sealed transport config entered in Settings > Alerts > Mail;
-- providers microsoft_graph and gmail_api join smtp/resend/sendgrid/mailgun.
-- The channel ships OFF; nothing here switches mail on or stores a secret.
-- Mirror: db/sql/202612311811_con09_mail_oauth2.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

DO $$ BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings (key,value,description,updated_at) VALUES
  ('mail.oauth','{"enabled":false,"auth_method":"password","provider":"smtp","oauth_provider":"microsoft"}'::jsonb,'Mail OAuth2 choice. Off by default; auth method, provider, tenant, client and mailbox are set from Settings > Alerts > Mail, secrets stay sealed in the transport store.',now())
  ON CONFLICT (key) DO NOTHING;
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  INSERT INTO public.settings_registry (key,group_name,kind,default_value,owner_door,screen,description,source,updated_at,scopes,validation,editor,audit_policy,consumers) VALUES
  ('mail.oauth','mail','object','{"enabled":false,"auth_method":"password"}'::jsonb,'admin_save_notification_transport','/admin/settings/alerts/mail','Mail OAuth2 (XOAUTH2, Microsoft Graph sendMail, Gmail API)','con-09 registry',now(),ARRAY['global'],'{}'::jsonb,'{"control":"object","section":"alerts","label_en":"Mail OAuth2","label_ar":"OAuth2 للبريد"}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"api","route":"/admin/mail/transport","en":"Mail OAuth2","ar":"OAuth2 للبريد"}]'::jsonb)
  ON CONFLICT (key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin read of the mail auth choice; never a secret.
DECLARE v jsonb; c jsonb; e boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value INTO v FROM public.settings WHERE key = 'mail.oauth';
  SELECT config, enabled INTO c, e FROM public.notification_transport_settings WHERE channel = 'smtp';
  RETURN jsonb_build_object(
    'enabled', coalesce(e, false),
    'provider', coalesce(c ->> 'provider', v ->> 'provider', 'smtp'),
    'auth_method', coalesce(c ->> 'auth_method', v ->> 'auth_method', 'password'),
    'oauth_provider', coalesce(c ->> 'oauth_provider', v ->> 'oauth_provider', 'microsoft'),
    'tenant_id', c ->> 'tenant_id',
    'client_id', c ->> 'client_id',
    'mailbox', c ->> 'mailbox',
    'has_private_ca', coalesce(c ->> 'ca_pem', '') <> '');
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_oauth_config_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
