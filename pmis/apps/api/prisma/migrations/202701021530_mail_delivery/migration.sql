-- 202701021530_mail_delivery (package 7 Resend/SendGrid/Mailgun): signed delivery
-- webhooks land in a deduped delivery log, hard bounce/complaint/unsubscribe
-- suppress future sends, webhook secrets are sealed in settings (never env,
-- never returned), Test Connection is recorded for the exact provider
-- fingerprint, and delete removes webhook secret/test/suppressions.
-- Sending stays in the one mail_outbox queue; no parallel queue.
-- Mirror: apps/api/prisma/migrations/202701021530_mail_delivery/migration.sql
CREATE TABLE IF NOT EXISTS public.mail_delivery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('resend','sendgrid','mailgun')),
  kind text NOT NULL,
  message_id text,
  recipient text,
  dedupe_key text NOT NULL UNIQUE,
  suppress boolean NOT NULL DEFAULT false,
  retryable boolean NOT NULL DEFAULT false,
  provider_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.mail_suppressions (
  provider text NOT NULL CHECK (provider IN ('resend','sendgrid','mailgun')),
  recipient text NOT NULL,
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, recipient)
);
ALTER TABLE public.mail_delivery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_delivery_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.mail_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_suppressions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_none ON public.mail_delivery_events;
CREATE POLICY rls_none ON public.mail_delivery_events TO sham_app, pmis_app
  USING (false);
DROP POLICY IF EXISTS rls_none ON public.mail_suppressions;
CREATE POLICY rls_none ON public.mail_suppressions TO sham_app, pmis_app
  USING (false);

CREATE OR REPLACE FUNCTION public.mail_provider_fingerprint(p_provider text,p_from text,p_domain text,p_api_base text,p_secret_sealed boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',coalesce(p_provider,''),lower(coalesce(p_from,'')),
    coalesce(p_domain,''),coalesce(p_api_base,''),
    CASE WHEN coalesce(p_secret_sealed,false) THEN '1' ELSE '0' END),'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.mail_webhook_secret_save(p_provider text,p_secret_enc text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('resend','sendgrid','mailgun') OR NULLIF(p_secret_enc,'') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/provider","code":"invalid","message":"Provider and sealed webhook secret."}]}'; END IF;
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('mail.delivery','{}'::jsonb,'Package 7: sealed Resend/SendGrid/Mailgun webhook secrets.',now(),public.app_actor())
  ON CONFLICT(key) DO NOTHING;
  SELECT value INTO v FROM public.settings WHERE key='mail.delivery' FOR UPDATE;
  v:=jsonb_set(coalesce(v,'{}'::jsonb),ARRAY[p_provider],jsonb_build_object('secret_enc',p_secret_enc),true);
  UPDATE public.settings SET value=v,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery';
  PERFORM public.log_audit_write('mail_webhook_secret_save','setting','mail.delivery',NULL,
    jsonb_build_object('provider',p_provider,'has_secret',true),btrim(p_reason));
  RETURN jsonb_build_object('provider',p_provider,'has_secret',true);
END $$;

CREATE OR REPLACE FUNCTION public.mail_webhook_secret_for(p_provider text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_delivery_webhook' THEN
    RAISE EXCEPTION 'mail webhook secret: signed webhook context required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN (SELECT value->p_provider->>'secret_enc' FROM public.settings WHERE key='mail.delivery');
END $$;

CREATE OR REPLACE FUNCTION public.mail_delivery_record(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n integer; prov text:=p_json->>'provider'; recip text:=lower(NULLIF(p_json->>'recipient',''));
BEGIN
  PERFORM public.arc19_caller_check('mail_delivery_record');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_delivery_webhook' THEN
    RAISE EXCEPTION 'mail delivery record: signed webhook context required' USING ERRCODE='insufficient_privilege'; END IF;
  IF prov NOT IN ('resend','sendgrid','mailgun') OR NULLIF(p_json->>'dedupe_key','') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  INSERT INTO public.mail_delivery_events(provider,kind,message_id,recipient,dedupe_key,suppress,retryable,provider_at)
  VALUES(prov,left(coalesce(p_json->>'kind','unknown'),50),left(p_json->>'message_id',500),recip,
    p_json->>'dedupe_key',coalesce((p_json->>'suppress')::boolean,false),
    coalesce((p_json->>'retryable')::boolean,false),
    CASE WHEN p_json->>'at' ~ '^[0-9]+$' THEN to_timestamp((p_json->>'at')::bigint) END)
  ON CONFLICT(dedupe_key) DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n>0 AND coalesce((p_json->>'suppress')::boolean,false) AND recip IS NOT NULL THEN
    INSERT INTO public.mail_suppressions(provider,recipient,kind)
    VALUES(prov,recip,left(coalesce(p_json->>'kind','unknown'),50))
    ON CONFLICT(provider,recipient) DO UPDATE SET kind=EXCLUDED.kind,created_at=now();
  END IF;
  RETURN jsonb_build_object('recorded',n>0,'duplicate',n=0,'suppressed',
    recip IS NOT NULL AND EXISTS(SELECT 1 FROM public.mail_suppressions WHERE provider=prov AND recipient=recip));
END $$;

CREATE OR REPLACE FUNCTION public.mail_suppressed(p_provider text,p_recipient text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_send' THEN
    RAISE EXCEPTION 'mail suppression check: signed mail_send job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN EXISTS(SELECT 1 FROM public.mail_suppressions
    WHERE provider=p_provider AND recipient=lower(trim(p_recipient)));
END $$;

CREATE OR REPLACE FUNCTION public.mail_provider_record_test(p_provider text,p_fingerprint text,p_ok boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rec jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('resend','sendgrid','mailgun') OR coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  rec:=jsonb_build_object('fingerprint',p_fingerprint,'ok',coalesce(p_ok,false),
    'at',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('mail.delivery.test',jsonb_build_object(p_provider,rec),'Package 7: last email API Test Connection per provider.',now(),public.app_actor())
  ON CONFLICT(key) DO UPDATE SET value=jsonb_set(public.settings.value,ARRAY[p_provider],rec,true),
    updated_at=clock_timestamp(),updated_by=public.app_actor();
  PERFORM public.log_audit_write('mail_provider_test','setting','mail.delivery',NULL,
    jsonb_build_object('provider',p_provider,'ok',coalesce(p_ok,false),'fingerprint',p_fingerprint),btrim(p_reason));
  RETURN rec;
END $$;

CREATE OR REPLACE FUNCTION public.mail_provider_last_test(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT value->p_provider FROM public.settings WHERE key='mail.delivery.test');
END $$;

CREATE OR REPLACE FUNCTION public.mail_provider_delete(p_provider text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('resend','sendgrid','mailgun') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery';
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery.test';
  DELETE FROM public.mail_suppressions WHERE provider=p_provider;
  GET DIAGNOSTICS n=ROW_COUNT;
  PERFORM public.log_audit_write('mail_provider_delete','setting','mail.delivery',NULL,
    jsonb_build_object('provider',p_provider,'suppressions_deleted',n),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'provider',p_provider,'suppressions_deleted',n);
END $$;

DO $$ DECLARE f text; BEGIN
  ALTER TABLE public.mail_delivery_events OWNER TO sham_definer;
  ALTER TABLE public.mail_suppressions OWNER TO sham_definer;
  FOREACH f IN ARRAY ARRAY['mail_provider_fingerprint(text,text,text,text,boolean)',
    'mail_webhook_secret_save(text,text,text)','mail_webhook_secret_for(text)',
    'mail_delivery_record(jsonb)','mail_suppressed(text,text)',
    'mail_provider_record_test(text,text,boolean,text)','mail_provider_last_test(text)',
    'mail_provider_delete(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer',f);
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
    REVOKE ALL ON public.mail_delivery_events,public.mail_suppressions FROM sham_app; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
    REVOKE ALL ON public.mail_delivery_events,public.mail_suppressions FROM sham_app; END IF;
END $$;
