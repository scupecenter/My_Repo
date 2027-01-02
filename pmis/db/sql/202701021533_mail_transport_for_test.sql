-- 202701021533_mail_transport_for_test (package 7 repair): Test Connection for an
-- email API provider must work while it is saved OFF, because activation is
-- refused without a fresh recorded pass. This admin door returns the exact
-- saved SMTP-channel configuration and its sealed secret to the API only
-- (unsealed in-server, never returned over HTTP). No env fallback.
-- Mirror: apps/api/prisma/migrations/202701021533_mail_transport_for_test/migration.sql
CREATE OR REPLACE FUNCTION public.mail_transport_for_test() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT enabled, config, secret_enc INTO t
    FROM public.notification_transport_settings WHERE channel='smtp';
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  RETURN jsonb_build_object('enabled', t.enabled, 'config', coalesce(t.config,'{}'::jsonb),
    'secret_enc', t.secret_enc);
END $$;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['mail_transport_for_test()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer',f);
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
  END LOOP;
END $$;
