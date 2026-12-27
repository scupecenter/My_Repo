-- 999987_push_providers (packages 8/23/60): Web Push endpoint/outcome rules
-- are enforced in the service; Expo/OneSignal join the ONE push_subscriptions
-- register (provider + device_token, no parallel table/queue) with sealed
-- provider secrets in settings push.providers, a recorded Test Connection
-- fingerprint gate before enabling, complete delete, and sender doors under
-- the signed web_push job context. FCM/APNs stay on connect_mobile_push.
-- Mirror: apps/api/prisma/migrations/999987_push_providers/migration.sql
ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'web'
    CHECK (provider IN ('web','expo','onesignal')),
  ADD COLUMN IF NOT EXISTS device_token text;
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.push_subscriptions'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) LIKE '%endpoint%https%' LOOP
    EXECUTE format('ALTER TABLE public.push_subscriptions DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.push_subscriptions DROP CONSTRAINT IF EXISTS push_subscriptions_endpoint_shape;
ALTER TABLE public.push_subscriptions ADD CONSTRAINT push_subscriptions_endpoint_shape
  CHECK (length(endpoint) BETWEEN 10 AND 2048 AND (endpoint LIKE 'https://%' OR endpoint LIKE 'device://%'));
CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_provider_token_key
  ON public.push_subscriptions(provider, device_token) WHERE device_token IS NOT NULL;

CREATE OR REPLACE FUNCTION public.push_provider_fingerprint(p_provider text, p_app_id text, p_secret_sealed boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',coalesce(p_provider,''),coalesce(p_app_id,''),
    CASE WHEN coalesce(p_secret_sealed,false) THEN '1' ELSE '0' END),'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.push_provider_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; p text; out jsonb:='{}'::jsonb; c jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value INTO v FROM public.settings WHERE key='push.providers';
  FOREACH p IN ARRAY ARRAY['expo','onesignal'] LOOP
    c:=coalesce(v->p,'{}'::jsonb);
    out:=out||jsonb_build_object(p,jsonb_build_object(
      'enabled',coalesce((c->>'enabled')::boolean,false),'app_id',coalesce(c->>'app_id',''),
      'has_secret',NULLIF(c->>'secret_enc','') IS NOT NULL));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; cur jsonb; nxt jsonb; t jsonb; prov text:=p_json->>'provider'; fp text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF prov NOT IN ('expo','onesignal') THEN RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/provider","code":"invalid","message":"expo or onesignal."}]}'; END IF;
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('push.providers','{}'::jsonb,'Packages 60: Expo/OneSignal push provider configuration, OFF by default.',now(),public.app_actor())
  ON CONFLICT(key) DO NOTHING;
  SELECT value INTO v FROM public.settings WHERE key='push.providers' FOR UPDATE;
  cur:=coalesce(v->prov,'{}'::jsonb);
  nxt:=jsonb_build_object('enabled',coalesce((p_json->>'enabled')::boolean,false),
    'app_id',coalesce(p_json->>'app_id',''),
    'secret_enc',CASE WHEN p_json ? 'secret_enc' THEN NULLIF(p_json->>'secret_enc','') ELSE cur->>'secret_enc' END);
  fp:=public.push_provider_fingerprint(prov,nxt->>'app_id',NULLIF(nxt->>'secret_enc','') IS NOT NULL);
  IF (nxt->>'enabled')::boolean AND (NOT coalesce((cur->>'enabled')::boolean,false)
      OR public.push_provider_fingerprint(prov,cur->>'app_id',NULLIF(cur->>'secret_enc','') IS NOT NULL) IS DISTINCT FROM fp
      OR (p_json ? 'secret_enc' AND cur->>'secret_enc' IS DISTINCT FROM nxt->>'secret_enc')) THEN
    SELECT value->prov INTO t FROM public.settings WHERE key='push.providers.test';
    IF t IS NULL OR coalesce((t->>'ok')::boolean,false) IS NOT TRUE
       OR (t->>'fingerprint') IS DISTINCT FROM fp
       OR coalesce((t->>'at')::timestamptz,'-infinity'::timestamptz) <= now()-interval '24 hours' THEN
      RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/enabled","code":"test_connection_required","message":"Save off, run Test Connection on this exact provider configuration, then enable."}]}';
    END IF;
  END IF;
  v:=jsonb_set(coalesce(v,'{}'::jsonb),ARRAY[prov],nxt,true);
  UPDATE public.settings SET value=v,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='push.providers';
  PERFORM public.log_audit_write('push_provider_save','setting','push.providers',NULL,
    jsonb_build_object('provider',prov,'enabled',(nxt->>'enabled')::boolean,'app_id',nxt->>'app_id',
      'has_secret',NULLIF(nxt->>'secret_enc','') IS NOT NULL),btrim(p_reason));
  RETURN public.push_provider_config_json();
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_record_test(p_provider text,p_fingerprint text,p_ok boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; rec jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('expo','onesignal') OR coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/fingerprint","code":"invalid","message":"Provider and fingerprint."}]}'; END IF;
  rec:=jsonb_build_object('fingerprint',p_fingerprint,'ok',coalesce(p_ok,false),
    'at',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('push.providers.test',jsonb_build_object(p_provider,rec),'Packages 60: last Expo/OneSignal Test Connection per provider.',now(),public.app_actor())
  ON CONFLICT(key) DO UPDATE SET value=jsonb_set(public.settings.value,ARRAY[p_provider],rec,true),
    updated_at=clock_timestamp(),updated_by=public.app_actor();
  PERFORM public.log_audit_write('push_provider_test','setting','push.providers',NULL,
    jsonb_build_object('provider',p_provider,'ok',coalesce(p_ok,false),'fingerprint',p_fingerprint),btrim(p_reason));
  RETURN rec;
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_for_test(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT coalesce(value->p_provider,'{}'::jsonb) FROM public.settings WHERE key='push.providers');
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_delete(p_provider text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('expo','onesignal') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='push.providers';
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='push.providers.test';
  DELETE FROM public.push_subscriptions WHERE provider=p_provider;
  GET DIAGNOSTICS n=ROW_COUNT;
  PERFORM public.log_audit_write('push_provider_delete','setting','push.providers',NULL,
    jsonb_build_object('provider',p_provider,'subscriptions_deleted',n),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'provider',p_provider,'subscriptions_deleted',n);
END $$;

CREATE OR REPLACE FUNCTION public.push_device_register(p_provider text,p_token text,p_ua text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_actor uuid:=public.app_actor(); v_id uuid;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_provider NOT IN ('expo','onesignal') OR length(coalesce(p_token,'')) NOT BETWEEN 8 AND 4096 THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/token","code":"invalid","message":"Device token."}]}'; END IF;
  INSERT INTO public.push_subscriptions(user_id,endpoint,p256dh,auth,user_agent,provider,device_token)
  VALUES(v_actor,'device://'||p_provider||'/'||encode(sha256(convert_to(p_token,'UTF8')),'hex'),
    'device-token','device-token',left(p_ua,300),p_provider,p_token)
  ON CONFLICT(provider,device_token) WHERE device_token IS NOT NULL
  DO UPDATE SET user_id=v_actor,user_agent=EXCLUDED.user_agent,last_notification_at=now(),failed_count=0
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id',v_id,'provider',p_provider,
    'count',(SELECT count(*) FROM public.push_subscriptions WHERE user_id=v_actor AND provider=p_provider));
END $$;

CREATE OR REPLACE FUNCTION public.push_device_unregister(p_provider text,p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_actor uuid:=public.app_actor(); n integer;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  DELETE FROM public.push_subscriptions WHERE provider=p_provider AND device_token=p_token AND user_id=v_actor;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN jsonb_build_object('removed',n,'provider',p_provider);
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_config_for_sender() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push provider secrets: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN coalesce((SELECT value FROM public.settings WHERE key='push.providers'),'{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.push_device_due(p_limit integer)
RETURNS TABLE(sub_id uuid,provider text,device_token text,newest timestamptz,n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_device_due: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN QUERY SELECT s.id,s.provider,s.device_token,max(n.created_at),count(*)::int
  FROM public.push_subscriptions s
  JOIN public.users u ON u.id=s.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL
  JOIN public.notifications n ON n.user_id=s.user_id AND n.channel='in_app' AND n.read_at IS NULL
    AND n.created_at>s.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until<=now())
  WHERE s.provider IN ('expo','onesignal') AND s.device_token IS NOT NULL
  GROUP BY s.id,s.provider,s.device_token ORDER BY min(n.created_at)
  LIMIT greatest(1,least(p_limit,200));
END $$;

CREATE OR REPLACE FUNCTION public.push_device_mark(p_sub uuid,p_up_to timestamptz,p_outcome text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_device_mark: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_outcome NOT IN ('ok','gone','failed') THEN RAISE EXCEPTION 'push_device_mark: bad outcome'; END IF;
  IF p_outcome='ok' THEN
    UPDATE public.push_subscriptions SET last_notification_at=p_up_to,last_pushed_at=now(),failed_count=0 WHERE id=p_sub;
  ELSIF p_outcome='gone' THEN DELETE FROM public.push_subscriptions WHERE id=p_sub;
  ELSE
    UPDATE public.push_subscriptions SET failed_count=failed_count+1 WHERE id=p_sub;
    DELETE FROM public.push_subscriptions WHERE id=p_sub AND failed_count>=10;
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['push_provider_fingerprint(text,text,boolean)','push_provider_config_json()',
    'push_provider_save(jsonb,text)','push_provider_record_test(text,text,boolean,text)',
    'push_provider_for_test(text)','push_provider_delete(text,text)',
    'push_device_register(text,text,text)','push_device_unregister(text,text)',
    'push_provider_config_for_sender()','push_device_due(integer)','push_device_mark(uuid,timestamptz,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer',f);
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app',f); END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
  END LOOP;
END $$;

-- Repair (packages 8/23/60): sealed Settings runtime (no env fallback), field
-- mapping + conflict policy inside the test fingerprint, Expo receipts applied
-- locally, cursor-paginated incoming subscriptions. Same doors/RBAC/FORCE RLS.
ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS expo_receipt_id text,
  ADD COLUMN IF NOT EXISTS expo_receipt_at timestamptz;
CREATE INDEX IF NOT EXISTS push_subscriptions_receipt_idx
  ON public.push_subscriptions(expo_receipt_at) WHERE expo_receipt_id IS NOT NULL;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.notification_transport_runtime(p_channel text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_channel NOT IN ('smtp','vapid') THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('enabled',enabled,'config',config,'secret_enc',secret_enc)
          FROM public.notification_transport_settings WHERE channel=p_channel);
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_fingerprint(
  p_provider text,p_app_id text,p_secret_sealed boolean,p_mapping jsonb,p_policy text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',coalesce(p_provider,''),coalesce(p_app_id,''),
    CASE WHEN coalesce(p_secret_sealed,false) THEN '1' ELSE '0' END,
    coalesce((SELECT string_agg(k||'='||v,',' ORDER BY k) FROM jsonb_each_text(coalesce(p_mapping,'{}'::jsonb)) AS e(k,v)),''),
    coalesce(p_policy,'newest_wins')),'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.push_provider_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; p text; out jsonb:='{}'::jsonb; c jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value INTO v FROM public.settings WHERE key='push.providers';
  FOREACH p IN ARRAY ARRAY['expo','onesignal'] LOOP
    c:=coalesce(v->p,'{}'::jsonb);
    out:=out||jsonb_build_object(p,jsonb_build_object(
      'enabled',coalesce((c->>'enabled')::boolean,false),'app_id',coalesce(c->>'app_id',''),
      'has_secret',NULLIF(c->>'secret_enc','') IS NOT NULL,
      'field_mapping',coalesce(c->'field_mapping','{}'::jsonb),
      'conflict_policy',coalesce(c->>'conflict_policy','newest_wins')));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; cur jsonb; nxt jsonb; t jsonb; prov text:=p_json->>'provider'; fp text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF prov NOT IN ('expo','onesignal') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  IF coalesce(p_json->>'conflict_policy','newest_wins') NOT IN ('newest_wins','keep_first','reject') THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('push.providers','{}'::jsonb,'Packages 60: Expo/OneSignal push provider configuration, OFF by default.',now(),public.app_actor())
  ON CONFLICT(key) DO NOTHING;
  SELECT value INTO v FROM public.settings WHERE key='push.providers' FOR UPDATE;
  cur:=coalesce(v->prov,'{}'::jsonb);
  nxt:=jsonb_build_object('enabled',coalesce((p_json->>'enabled')::boolean,false),
    'app_id',coalesce(p_json->>'app_id',''),
    'field_mapping',coalesce(p_json->'field_mapping','{}'::jsonb),
    'conflict_policy',coalesce(p_json->>'conflict_policy','newest_wins'),
    'secret_enc',CASE WHEN p_json ? 'secret_enc' THEN NULLIF(p_json->>'secret_enc','') ELSE cur->>'secret_enc' END);
  fp:=public.push_provider_fingerprint(prov,nxt->>'app_id',NULLIF(nxt->>'secret_enc','') IS NOT NULL,
    nxt->'field_mapping',nxt->>'conflict_policy');
  IF (nxt->>'enabled')::boolean AND (NOT coalesce((cur->>'enabled')::boolean,false)
      OR public.push_provider_fingerprint(prov,cur->>'app_id',NULLIF(cur->>'secret_enc','') IS NOT NULL,
           coalesce(cur->'field_mapping','{}'::jsonb),coalesce(cur->>'conflict_policy','newest_wins')) IS DISTINCT FROM fp
      OR (p_json ? 'secret_enc' AND cur->>'secret_enc' IS DISTINCT FROM nxt->>'secret_enc')) THEN
    SELECT value->prov INTO t FROM public.settings WHERE key='push.providers.test';
    IF t IS NULL OR coalesce((t->>'ok')::boolean,false) IS NOT TRUE
       OR (t->>'fingerprint') IS DISTINCT FROM fp
       OR coalesce((t->>'at')::timestamptz,'-infinity'::timestamptz) <= now()-interval '24 hours' THEN
      RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/enabled","code":"test_connection_required","message":"Save off, run Test Connection on this exact provider configuration, then enable."}]}';
    END IF;
  END IF;
  v:=jsonb_set(coalesce(v,'{}'::jsonb),ARRAY[prov],nxt,true);
  UPDATE public.settings SET value=v,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='push.providers';
  PERFORM public.log_audit_write('push_provider_save','setting','push.providers',NULL,
    jsonb_build_object('provider',prov,'enabled',(nxt->>'enabled')::boolean,'app_id',nxt->>'app_id',
      'has_secret',NULLIF(nxt->>'secret_enc','') IS NOT NULL,
      'conflict_policy',nxt->>'conflict_policy'),btrim(p_reason));
  RETURN public.push_provider_config_json();
END $$;

CREATE OR REPLACE FUNCTION public.push_device_register(p_provider text,p_token text,p_ua text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_actor uuid:=public.app_actor(); v_id uuid; v_owner uuid; v_policy text;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_provider NOT IN ('expo','onesignal') OR length(coalesce(p_token,'')) NOT BETWEEN 8 AND 4096 THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  SELECT user_id INTO v_owner FROM public.push_subscriptions
   WHERE provider=p_provider AND device_token=p_token;
  IF v_owner IS NOT NULL AND v_owner IS DISTINCT FROM v_actor THEN
    SELECT coalesce(value->p_provider->>'conflict_policy','newest_wins') INTO v_policy
      FROM public.settings WHERE key='push.providers';
    IF coalesce(v_policy,'newest_wins') IN ('keep_first','reject') THEN
      RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/token","code":"conflict","message":"This device token belongs to another person."}]}';
    END IF;
  END IF;
  INSERT INTO public.push_subscriptions(user_id,endpoint,p256dh,auth,user_agent,provider,device_token)
  VALUES(v_actor,'device://'||p_provider||'/'||encode(sha256(convert_to(p_token,'UTF8')),'hex'),
    'device-token','device-token',left(p_ua,300),p_provider,p_token)
  ON CONFLICT(provider,device_token) WHERE device_token IS NOT NULL
  DO UPDATE SET user_id=v_actor,user_agent=EXCLUDED.user_agent,last_notification_at=now(),failed_count=0
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id',v_id,'provider',p_provider,
    'count',(SELECT count(*) FROM public.push_subscriptions WHERE user_id=v_actor AND provider=p_provider));
END $$;

CREATE OR REPLACE FUNCTION public.push_expo_receipt_store(p_sub uuid,p_receipt text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_expo_receipt_store: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  UPDATE public.push_subscriptions SET expo_receipt_id=p_receipt,expo_receipt_at=now() WHERE id=p_sub;
END $$;

CREATE OR REPLACE FUNCTION public.push_expo_receipts_due(p_limit integer)
RETURNS TABLE(sub_id uuid,receipt_id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_expo_receipts_due: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN QUERY SELECT id,expo_receipt_id FROM public.push_subscriptions
   WHERE provider='expo' AND expo_receipt_id IS NOT NULL
     AND expo_receipt_at <= now()-interval '15 minutes'
   ORDER BY expo_receipt_at,id LIMIT greatest(1,least(p_limit,100));
END $$;

CREATE OR REPLACE FUNCTION public.push_expo_receipt_mark(p_sub uuid,p_outcome text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_expo_receipt_mark: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_outcome='gone' THEN DELETE FROM public.push_subscriptions WHERE id=p_sub;
  ELSIF p_outcome='ok' THEN
    UPDATE public.push_subscriptions SET expo_receipt_id=NULL,expo_receipt_at=NULL,failed_count=0 WHERE id=p_sub;
  ELSE
    UPDATE public.push_subscriptions SET expo_receipt_id=NULL,expo_receipt_at=NULL,
      failed_count=failed_count+1 WHERE id=p_sub;
    DELETE FROM public.push_subscriptions WHERE id=p_sub AND failed_count>=10;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_subscriptions_json(
  p_provider text,p_limit integer,p_cursor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE lim integer:=greatest(1,least(coalesce(p_limit,50),200)); items jsonb; nxt uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('id',id,'provider',provider,'user_id',user_id,
      'token_hint',CASE WHEN device_token IS NULL THEN NULL ELSE '...'||right(device_token,4) END,
      'failed_count',failed_count,'last_pushed_at',last_pushed_at,
      'has_receipt',expo_receipt_id IS NOT NULL) AS x
    FROM public.push_subscriptions
    WHERE provider=p_provider AND (p_cursor IS NULL OR id>p_cursor)
    ORDER BY id LIMIT lim) s;
  IF jsonb_array_length(items)=lim THEN nxt:=(items->(lim-1)->>'id')::uuid; END IF;
  RETURN jsonb_build_object('items',items,'next_cursor',nxt,'limit',lim);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['notification_transport_runtime(text)',
    'push_provider_fingerprint(text,text,boolean,jsonb,text)',
    'push_expo_receipt_store(uuid,text)','push_expo_receipts_due(integer)',
    'push_expo_receipt_mark(uuid,text)','push_provider_subscriptions_json(text,integer,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer',f);
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app',f); END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
  END LOOP;
END $$;
