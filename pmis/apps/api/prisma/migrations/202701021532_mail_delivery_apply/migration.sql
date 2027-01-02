-- 202701021532_mail_delivery_apply (package 7 repair, Resend/SendGrid/Mailgun):
-- inbound delivery events are APPLIED to the local mail_outbox entity, not
-- only logged: mail_delivery_events gains a real FK to mail_outbox(id)
-- (linked by the provider message_id stored at send), a local_outcome and a
-- conflict flag; an AFTER INSERT trigger links, suppresses and moves the
-- outbox row (hard bounce/complaint/unsubscribe -> suppressed; delivered
-- never resurrects a dead/suppressed row, that is a recorded conflict).
-- Admin pagination door over the delivery log (cursor, provider/kind/
-- recipient filters), custom Field Mapping store (a hard signal can never
-- be mapped away from suppression), complete provider delete (transport
-- config + sealed API key cleared and the channel switched off, beside the
-- webhook secret/test/suppressions of 999988), and the fingerprint now
-- carries from_name + the sha256 of the secret so key rotation re-locks
-- activation. One queue (mail_outbox), one Outbox; no parallel log/queue.
-- Mirror: apps/api/prisma/migrations/202701021532_mail_delivery_apply/migration.sql
ALTER TABLE public.mail_delivery_events
  ADD COLUMN IF NOT EXISTS mail_id uuid REFERENCES public.mail_outbox(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS local_outcome text NOT NULL DEFAULT 'recorded',
  ADD COLUMN IF NOT EXISTS conflict boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS mail_delivery_events_page
  ON public.mail_delivery_events (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS mail_delivery_events_mail
  ON public.mail_delivery_events (mail_id) WHERE mail_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS mail_delivery_events_recipient
  ON public.mail_delivery_events (provider, recipient, created_at DESC);

CREATE OR REPLACE FUNCTION public.mail_delivery_apply() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE m record;
BEGIN
  PERFORM public.arc19_caller_check('mail_delivery_apply');
  IF NEW.custom_fields->>'idempotency_key' ~ '^[0-9a-fA-F-]{36}$' THEN
    SELECT id, status INTO m FROM public.mail_outbox
     WHERE id = (NEW.custom_fields->>'idempotency_key')::uuid;
  END IF;
  IF m.id IS NULL AND NEW.message_id IS NOT NULL THEN
    SELECT id, status INTO m FROM public.mail_outbox
     WHERE message_id = NEW.message_id
        OR message_id = '<' || NEW.message_id || '>'
        OR '<' || message_id || '>' = NEW.message_id
     ORDER BY created_at DESC LIMIT 1;
  END IF;
  IF m.id IS NOT NULL THEN
    UPDATE public.mail_delivery_events SET mail_id = m.id, applied_at = clock_timestamp()
     WHERE id = NEW.id;
    IF NEW.suppress AND m.status IN ('queued','sending','sent') THEN
      UPDATE public.mail_outbox SET status = 'suppressed', locked_until = NULL,
        last_error = 'suppressed by provider feedback: ' || NEW.kind WHERE id = m.id;
    ELSIF NEW.kind = 'delivered' AND m.status IN ('dead','suppressed') THEN
      UPDATE public.mail_delivery_events SET conflict = true WHERE id = NEW.id;
    END IF;
  END IF;
  IF NEW.suppress AND NEW.recipient IS NOT NULL THEN
    INSERT INTO public.mail_suppressions(provider, recipient, kind)
    VALUES (NEW.provider, NEW.recipient, NEW.kind)
    ON CONFLICT (provider, recipient) DO UPDATE SET kind = EXCLUDED.kind, created_at = now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mail_delivery_apply_trg ON public.mail_delivery_events;
CREATE TRIGGER mail_delivery_apply_trg AFTER INSERT ON public.mail_delivery_events
  FOR EACH ROW EXECUTE FUNCTION public.mail_delivery_apply();

-- Record door (999988) now carries local_outcome/conflict; the trigger does
-- the linking/suppression/outbox move, so every insert path applies alike.
CREATE OR REPLACE FUNCTION public.mail_delivery_record(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n integer; prov text:=p_json->>'provider'; recip text:=lower(NULLIF(p_json->>'recipient',''));
BEGIN
  PERFORM public.arc19_caller_check('mail_delivery_record');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_delivery_webhook' THEN
    RAISE EXCEPTION 'mail delivery record: signed webhook context required' USING ERRCODE='insufficient_privilege'; END IF;
  IF prov NOT IN ('resend','sendgrid','mailgun') OR NULLIF(p_json->>'dedupe_key','') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  INSERT INTO public.mail_delivery_events(provider,kind,message_id,recipient,dedupe_key,suppress,retryable,provider_at,local_outcome,conflict,custom_fields)
  VALUES(prov,left(coalesce(p_json->>'kind','unknown'),50),left(p_json->>'message_id',500),recip,
    p_json->>'dedupe_key',coalesce((p_json->>'suppress')::boolean,false),
    coalesce((p_json->>'retryable')::boolean,false),
    CASE WHEN p_json->>'at' ~ '^[0-9]+$' THEN to_timestamp((p_json->>'at')::bigint) END,
    left(coalesce(p_json->>'localOutcome',p_json->>'local_outcome','recorded'),50),
    coalesce((p_json->>'conflict')::boolean,false),
    CASE WHEN jsonb_typeof(p_json->'customFields')='object' THEN p_json->'customFields'
         WHEN jsonb_typeof(p_json->'custom_fields')='object' THEN p_json->'custom_fields'
         ELSE '{}'::jsonb END)
  ON CONFLICT(dedupe_key) DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN jsonb_build_object('recorded',n>0,'duplicate',n=0,'suppressed',
    recip IS NOT NULL AND EXISTS(SELECT 1 FROM public.mail_suppressions WHERE provider=prov AND recipient=recip));
END $$;

-- Admin pagination over the inbound delivery log (RBAC: mail_can_read).
CREATE OR REPLACE FUNCTION public.mail_delivery_events_page(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE lim integer := least(greatest(coalesce((p_json->>'limit')::int,50),1),200);
BEGIN
  IF NOT public.mail_can_read() THEN
    RAISE EXCEPTION 'mail delivery log: System Admin or view on admin.system_log required'
      USING ERRCODE='insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('items', coalesce(jsonb_agg(x ORDER BY x_created DESC, x_id DESC),'[]'::jsonb),
      'next_cursor', CASE WHEN count(*) > lim THEN
        (SELECT jsonb_build_array(to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), id)
           FROM (SELECT created_at, id FROM public.mail_delivery_events e
                  WHERE (p_json->>'provider' IS NULL OR e.provider = p_json->>'provider')
                    AND (p_json->>'kind' IS NULL OR e.kind = p_json->>'kind')
                    AND (p_json->>'recipient' IS NULL OR e.recipient = lower(p_json->>'recipient'))
                    AND (p_json->'cursor' IS NULL OR (e.created_at, e.id) <
                         ((p_json->'cursor'->>0)::timestamptz, (p_json->'cursor'->>1)::uuid))
                  ORDER BY e.created_at DESC, e.id DESC OFFSET lim - 1 LIMIT 1) c) END)
    FROM (SELECT jsonb_build_object('id',e.id,'provider',e.provider,'kind',e.kind,
            'local_outcome',e.local_outcome,'conflict',e.conflict,'mail_id',e.mail_id,
            'message_id',e.message_id,'recipient',e.recipient,'suppress',e.suppress,
            'retryable',e.retryable,'provider_at',e.provider_at,'created_at',e.created_at) AS x,
            e.created_at AS x_created, e.id AS x_id
          FROM public.mail_delivery_events e
          WHERE (p_json->>'provider' IS NULL OR e.provider = p_json->>'provider')
            AND (p_json->>'kind' IS NULL OR e.kind = p_json->>'kind')
            AND (p_json->>'recipient' IS NULL OR e.recipient = lower(p_json->>'recipient'))
            AND (p_json->'cursor' IS NULL OR (e.created_at, e.id) <
                 ((p_json->'cursor'->>0)::timestamptz, (p_json->'cursor'->>1)::uuid))
          ORDER BY e.created_at DESC, e.id DESC LIMIT lim + 1) s);
END $$;

-- Custom Field Mapping store: kind -> local outcome, per provider.
CREATE OR REPLACE FUNCTION public.mail_field_mapping_save(p_provider text,p_mapping jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('resend','sendgrid','mailgun') OR jsonb_typeof(p_mapping) <> 'object' THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('mail.delivery.mapping','{}'::jsonb,'Package 7: custom provider-event field mapping.',now(),public.app_actor())
  ON CONFLICT(key) DO NOTHING;
  SELECT value INTO v FROM public.settings WHERE key='mail.delivery.mapping' FOR UPDATE;
  v:=jsonb_set(coalesce(v,'{}'::jsonb),ARRAY[p_provider],p_mapping,true);
  UPDATE public.settings SET value=v,updated_by=public.app_actor(),updated_at=clock_timestamp()
   WHERE key='mail.delivery.mapping';
  PERFORM public.log_audit_write('mail_field_mapping_save','setting','mail.delivery.mapping',NULL,
    jsonb_build_object('provider',p_provider,'mapping',p_mapping),btrim(p_reason));
  RETURN jsonb_build_object('provider',p_provider,'mapping',p_mapping);
END $$;
CREATE OR REPLACE FUNCTION public.mail_field_mapping_for(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_delivery_webhook'
     AND NOT public.mail_can_read() THEN
    RAISE EXCEPTION 'mail field mapping: signed webhook or admin context required'
      USING ERRCODE='insufficient_privilege'; END IF;
  RETURN coalesce((SELECT value->p_provider FROM public.settings WHERE key='mail.delivery.mapping'),'{}'::jsonb);
END $$;

-- Fingerprint with from_name + secret hash (canonical form in
-- mail-delivery-events.ts mailProviderFingerprint).
CREATE OR REPLACE FUNCTION public.mail_provider_fingerprint(p_provider text,p_from text,p_from_name text,p_domain text,p_api_base text,p_secret_sealed boolean,p_secret_hash text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',coalesce(p_provider,''),lower(coalesce(p_from,'')),
    coalesce(p_from_name,''),coalesce(p_domain,''),coalesce(p_api_base,''),
    CASE WHEN coalesce(p_secret_sealed,false) THEN '1' ELSE '0' END,
    coalesce(p_secret_hash,'')),'UTF8')),'hex') $$;

-- Complete delete: transport config + sealed API key + channel off, beside
-- webhook secret / recorded test / suppressions / field mapping.
CREATE OR REPLACE FUNCTION public.mail_provider_delete(p_provider text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint; cleared boolean := false;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('resend','sendgrid','mailgun') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  UPDATE public.notification_transport_settings
     SET enabled = false, secret_enc = NULL, version = version + 1,
         config = config - 'provider' - 'from_name' - 'api_domain' - 'api_host' - 'domain' - 'api_base',
         updated_at = clock_timestamp()
   WHERE channel = 'smtp' AND config->>'provider' = p_provider;
  GET DIAGNOSTICS n = ROW_COUNT; cleared := n > 0;
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery';
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery.test';
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery.mapping';
  DELETE FROM public.mail_suppressions WHERE provider=p_provider;
  GET DIAGNOSTICS n=ROW_COUNT;
  PERFORM public.log_audit_write('mail_provider_delete','setting','mail.delivery',NULL,
    jsonb_build_object('provider',p_provider,'suppressions_deleted',n,'transport_cleared',cleared),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'provider',p_provider,
    'suppressions_deleted',n,'transport_cleared',cleared);
END $$;

-- Fingerprint with webhook-secret hash + field mapping (canonical form in
-- mail-delivery-events.ts): ancillary edits re-lock activation.
CREATE OR REPLACE FUNCTION public.mail_provider_fingerprint(p_provider text,p_from text,p_from_name text,p_domain text,p_api_base text,p_secret_sealed boolean,p_secret_hash text,p_webhook_hash text,p_mapping jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',coalesce(p_provider,''),lower(coalesce(p_from,'')),
    coalesce(p_from_name,''),coalesce(p_domain,''),coalesce(p_api_base,''),
    CASE WHEN coalesce(p_secret_sealed,false) THEN '1' ELSE '0' END,
    coalesce(p_secret_hash,''),coalesce(p_webhook_hash,''),
    coalesce(p_mapping,'{}'::jsonb)::text),'UTF8')),'hex') $$;

-- Admin door for the fingerprint inputs (sealed webhook secret stays sealed;
-- the API unseals in-server only and hashes it, never returns it).
CREATE OR REPLACE FUNCTION public.mail_delivery_config_for(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'webhook_secret_enc',(SELECT value->p_provider->>'secret_enc' FROM public.settings WHERE key='mail.delivery'),
    'mapping',coalesce((SELECT value->p_provider FROM public.settings WHERE key='mail.delivery.mapping'),'{}'::jsonb));
END $$;

-- Report Center source (package 7): delivery outcomes by provider/kind,
-- counts only, no recipient or secret material. RBAC: mail_can_read.
CREATE OR REPLACE FUNCTION public.mail_delivery_report(p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT public.mail_can_read() THEN
    RAISE EXCEPTION 'mail delivery report: System Admin or view on admin.system_log required'
      USING ERRCODE='insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(x ORDER BY x_provider,x_kind),'[]'::jsonb) FROM (
    SELECT jsonb_build_object('provider',provider,'kind',kind,'state',local_outcome,
      'events',count(*),'suppressed',count(*) FILTER (WHERE suppress),
      'conflicts',count(*) FILTER (WHERE conflict),
      'linked',count(mail_id),'created_at',max(created_at)) AS x,
      provider AS x_provider, kind AS x_kind
    FROM public.mail_delivery_events
    WHERE (p_from IS NULL OR created_at::date >= p_from)
      AND (p_to IS NULL OR created_at::date <= p_to)
    GROUP BY provider,kind,local_outcome) s);
END $$;

-- Settings registry declarations (OFF by default; screen /settings/alerts/mail).
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('mail.delivery','mail','object','{}'::jsonb,'mail_webhook_secret_save','/settings/alerts/mail',
       'Sealed Resend/SendGrid/Mailgun webhook secrets (package 7). Off by default; write-only, never returned.',
       'package 7 (999989): declared with its doors',now(),ARRAY['global'],'{}'::jsonb,
       '{"control":"json","section":"alerts/mail","label_en":"Mail provider delivery","label_ar":"تسليم مزود البريد","order":104}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/alerts/mail","en":"Mail settings screen","ar":"شاشة إعدادات البريد"},{"surface":"mobile","en":"Mail provider status","ar":"حالة مزود البريد"},{"surface":"report","en":"Mail delivery report","ar":"تقرير تسليم البريد"}]'::jsonb),
      ('mail.delivery.test','mail','object','{}'::jsonb,'mail_provider_record_test','/settings/alerts/mail',
       'Last recorded Test Connection per mail provider, bound to the configuration fingerprint (package 7).',
       'package 7 (999989): declared with its doors',now(),ARRAY['global'],'{}'::jsonb,
       '{"control":"json","section":"alerts/mail","label_en":"Mail provider test","label_ar":"اختبار مزود البريد","order":105}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/alerts/mail","en":"Mail settings screen","ar":"شاشة إعدادات البريد"}]'::jsonb),
      ('mail.delivery.mapping','mail','object','{}'::jsonb,'mail_field_mapping_save','/settings/alerts/mail',
       'Custom provider-event field mapping per mail provider (package 7); hard signals can never be mapped away from suppression.',
       'package 7 (999989): declared with its doors',now(),ARRAY['global'],'{}'::jsonb,
       '{"control":"json","section":"alerts/mail","label_en":"Mail field mapping","label_ar":"خريطة حقول البريد","order":106}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/alerts/mail","en":"Mail settings screen","ar":"شاشة إعدادات البريد"}]'::jsonb)
    ON CONFLICT(key) DO NOTHING;
  END IF;
END $$;


ALTER TABLE public.mail_delivery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_delivery_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.mail_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_suppressions FORCE ROW LEVEL SECURITY;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['mail_delivery_apply()','mail_delivery_record(jsonb)',
    'mail_delivery_events_page(jsonb)','mail_field_mapping_save(text,jsonb,text)',
    'mail_field_mapping_for(text)',
    'mail_provider_fingerprint(text,text,text,text,text,boolean,text)',
    'mail_provider_fingerprint(text,text,text,text,text,boolean,text,text,jsonb)',
    'mail_delivery_config_for(text)','mail_delivery_report(date,date)',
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

-- Data-reset classification (docs/ops/data-reset.md): the delivery log and the
-- suppression list are KEEP, like mail_outbox; register both in the plan.
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021532_mail_delivery_apply).
SELECT public.cat_reset_table_upsert('mail_delivery_events', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021532_mail_delivery_apply)');
SELECT public.cat_reset_table_upsert('mail_suppressions', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021532_mail_delivery_apply)');
