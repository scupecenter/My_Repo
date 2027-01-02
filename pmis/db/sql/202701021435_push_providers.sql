-- 202701021435_push_providers (packages 8/23/60): Web Push (VAPID), FCM/APNs (merged on
-- connect_mobile_push, untouched) and Expo/OneSignal join the ONE push_subscriptions
-- register (provider + device_token; user_id FK already exists) and the ONE
-- automation_event_outbox. Sealed secrets in Settings, OFF by default, no environment
-- fallback. Enabling requires a fresh recorded Test Connection whose fingerprint
-- covers the exact configuration including a hash of the sealed secret, so rotating
-- a secret invalidates an earlier test. Complete delete removes config, sealed
-- secret, recorded test and subscriptions; outbox outcomes stay read-only history.
-- Mirror: db/sql/202701021435_push_providers.sql (kept byte-identical).
ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'web'
    CHECK (provider IN ('web','expo','onesignal')),
  ADD COLUMN IF NOT EXISTS device_token text,
  ADD COLUMN IF NOT EXISTS expo_receipt_id text,
  ADD COLUMN IF NOT EXISTS expo_receipt_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS dead_letter_at timestamptz;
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
CREATE INDEX IF NOT EXISTS push_subscriptions_receipt_idx
  ON public.push_subscriptions(expo_receipt_at) WHERE expo_receipt_id IS NOT NULL;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.push_subscriptions_owner_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    NEW.last_notification_at := now(); NEW.failed_count := 0;
    NEW.expo_receipt_id := NULL; NEW.expo_receipt_at := NULL;
    NEW.next_attempt_at := NULL; NEW.dead_letter_at := NULL;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='push_subscriptions_owner_change'
                   AND tgrelid='public.push_subscriptions'::regclass AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER push_subscriptions_owner_change BEFORE UPDATE OF user_id '
      || 'ON public.push_subscriptions FOR EACH ROW '
      || 'EXECUTE FUNCTION public.push_subscriptions_owner_change()';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.push_emit_delivered(p_sub uuid, p_provider text, p_up_to timestamptz)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  BEGIN
    PERFORM public.automation_emit_event('push', 'push_delivered',
      jsonb_build_object('event_name','push.delivered','record_id',p_sub::text,
        'subject_id',p_sub::text,'subscription_id',p_sub::text),
      'push.delivered:'||p_provider||':'||p_sub::text||':'||coalesce(p_up_to::text,''));
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[p1] swallowed SQL error: %', SQLERRM;
  END;
END $$;

CREATE OR REPLACE FUNCTION public.push_record_outcome(p_sub uuid, p_provider text, p_outcome text, p_reason text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  PERFORM public.arc19_caller_check('push_record_outcome');
  -- The ONE automation_event_outbox is the only outcome record: no parallel
  -- delivery-log table or queue exists beside it.
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, created_at, updated_at, processed_at)
  VALUES ('push-outcome:' || v_id::text, 'push', 'push_delivery_outcome',
    jsonb_build_object('push_delivery', true, 'subscription_id', p_sub,
      'provider', p_provider, 'outcome', p_outcome,
      'reason', left(coalesce(nullif(p_reason,''), p_outcome), 80)),
    'push-outcome:' || v_id::text,
    CASE WHEN p_outcome IN ('dead', 'gone') THEN 'dead' ELSE 'done' END,
    0, now(), now(), now(), now())
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_fingerprint(
  p_provider text,p_app_id text,p_secret_enc text,p_mapping jsonb,p_policy text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',coalesce(p_provider,''),coalesce(p_app_id,''),
    CASE WHEN nullif(p_secret_enc,'') IS NULL THEN '' ELSE encode(sha256(convert_to(p_secret_enc,'UTF8')),'hex') END,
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
  fp:=public.push_provider_fingerprint(prov,nxt->>'app_id',nxt->>'secret_enc',
    nxt->'field_mapping',nxt->>'conflict_policy');
  IF (nxt->>'enabled')::boolean AND NULLIF(nxt->>'secret_enc','') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/secret","code":"required","message":"Enter the sealed provider secret before enabling."}]}';
  END IF;
  IF (nxt->>'enabled')::boolean AND (NOT coalesce((cur->>'enabled')::boolean,false)
      OR public.push_provider_fingerprint(prov,cur->>'app_id',cur->>'secret_enc',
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
  DO UPDATE SET user_id=v_actor,user_agent=EXCLUDED.user_agent,last_notification_at=now(),
    failed_count=0,dead_letter_at=NULL,next_attempt_at=NULL
  WHERE public.push_subscriptions.user_id=v_actor
     OR coalesce(v_policy,'newest_wins')='newest_wins'
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/token","code":"conflict","message":"This device token belongs to another person."}]}';
  END IF;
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
    AND s.dead_letter_at IS NULL AND (s.next_attempt_at IS NULL OR s.next_attempt_at<=now())
  GROUP BY s.id,s.provider,s.device_token ORDER BY min(n.created_at)
  LIMIT greatest(1,least(p_limit,200));
END $$;

CREATE OR REPLACE FUNCTION public.push_device_mark(p_sub uuid,p_up_to timestamptz,p_outcome text,p_reason text,p_retry_after integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_provider text;
BEGIN
  PERFORM public.arc19_caller_check('push_device_mark');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_device_mark: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_outcome NOT IN ('ok','gone','retry','dead') THEN RAISE EXCEPTION 'push_device_mark: bad outcome'; END IF;
  SELECT provider INTO v_provider FROM public.push_subscriptions WHERE id=p_sub;
  IF v_provider IS NULL THEN RETURN; END IF;
  PERFORM public.push_record_outcome(p_sub, v_provider, p_outcome, p_reason);
  IF p_outcome='ok' THEN
    UPDATE public.push_subscriptions SET last_notification_at=p_up_to,last_pushed_at=now(),
      failed_count=0,next_attempt_at=NULL WHERE id=p_sub;
    PERFORM public.push_emit_delivered(p_sub, v_provider, p_up_to);
  ELSIF p_outcome='gone' THEN DELETE FROM public.push_subscriptions WHERE id=p_sub;
  ELSIF p_outcome='retry' THEN
    UPDATE public.push_subscriptions SET failed_count=failed_count+1,
      next_attempt_at=now() + make_interval(secs => greatest(30,
        least(coalesce(p_retry_after,0),86400), least(3600, 30 * power(2, least(failed_count,6)))::int)),
      dead_letter_at=CASE WHEN failed_count+1>=10 THEN now() ELSE dead_letter_at END
     WHERE id=p_sub;
  ELSE
    UPDATE public.push_subscriptions SET failed_count=failed_count+1,dead_letter_at=now() WHERE id=p_sub;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.push_expo_receipt_store(p_sub uuid,p_receipt text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.arc19_caller_check('push_expo_receipt_store');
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
  PERFORM public.arc19_caller_check('push_expo_receipt_mark');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_expo_receipt_mark: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_outcome NOT IN ('ok','gone','retry','dead') THEN RAISE EXCEPTION 'push_expo_receipt_mark: bad outcome'; END IF;
  PERFORM public.push_record_outcome(p_sub,'expo',p_outcome,'expo_receipt');
  IF p_outcome='gone' THEN DELETE FROM public.push_subscriptions WHERE id=p_sub;
  ELSIF p_outcome='ok' THEN
    UPDATE public.push_subscriptions SET expo_receipt_id=NULL,expo_receipt_at=NULL,failed_count=0 WHERE id=p_sub;
  ELSIF p_outcome='retry' THEN
    UPDATE public.push_subscriptions SET expo_receipt_at=now(),failed_count=failed_count+1 WHERE id=p_sub;
  ELSE
    UPDATE public.push_subscriptions SET expo_receipt_id=NULL,expo_receipt_at=NULL,
      failed_count=failed_count+1,dead_letter_at=now() WHERE id=p_sub;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.push_provider_subscriptions_json(
  p_provider text,p_limit integer,p_cursor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE lim integer:=greatest(1,least(coalesce(p_limit,50),200)); items jsonb; nxt uuid; total integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]'::jsonb), count(*) INTO items, total FROM (
    SELECT jsonb_build_object('id',id,'provider',provider,'user_id',user_id,
      'token_hint',CASE WHEN device_token IS NULL THEN NULL ELSE '...'||right(device_token,4) END,
      'failed_count',failed_count,'last_pushed_at',last_pushed_at,
      'dead_letter',dead_letter_at IS NOT NULL,'next_attempt_at',next_attempt_at,'has_receipt',expo_receipt_id IS NOT NULL) AS x
    FROM public.push_subscriptions
    WHERE provider=p_provider AND (p_cursor IS NULL OR id>p_cursor)
    ORDER BY id LIMIT lim+1) s;
  IF total>lim THEN nxt:=(items->(lim-1)->>'id')::uuid; items:=items-lim; END IF;
  RETURN jsonb_build_object('items',items,'next_cursor',nxt,'limit',lim);
END $$;

CREATE OR REPLACE FUNCTION public.push_vapid_for_test() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_build_object('enabled',enabled,'config',config,'secret_enc',secret_enc)
                   FROM public.notification_transport_settings WHERE channel='vapid'), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.push_vapid_record_test(p_fingerprint text,p_ok boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rec jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  rec:=jsonb_build_object('fingerprint',p_fingerprint,'ok',coalesce(p_ok,false),
    'at',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('push.vapid.test',rec,'Package 8: last VAPID Test Connection.',now(),public.app_actor())
  ON CONFLICT(key) DO UPDATE SET value=rec,updated_at=clock_timestamp(),updated_by=public.app_actor();
  PERFORM public.log_audit_write('push_vapid_test','setting','push.vapid.test',NULL,
    jsonb_build_object('ok',coalesce(p_ok,false),'fingerprint',p_fingerprint),btrim(p_reason));
  RETURN rec;
END $$;

CREATE OR REPLACE FUNCTION public.push_vapid_test_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT value FROM public.settings WHERE key='push.vapid.test'),'{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.push_due(p_limit integer)
RETURNS TABLE(sub_id uuid,endpoint text,p256dh text,auth text,newest timestamptz,n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_due: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN QUERY SELECT s.id,s.endpoint,s.p256dh,s.auth,max(n.created_at),count(*)::int
  FROM public.push_subscriptions s
  JOIN public.users u ON u.id=s.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL
  JOIN public.notifications n ON n.user_id=s.user_id AND n.channel='in_app' AND n.read_at IS NULL
    AND n.created_at>s.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until<=now())
  WHERE s.provider='web' AND s.dead_letter_at IS NULL
    AND (s.next_attempt_at IS NULL OR s.next_attempt_at<=now())
  GROUP BY s.id,s.endpoint,s.p256dh,s.auth ORDER BY min(n.created_at)
  LIMIT greatest(1,least(p_limit,200));
END $$;

CREATE OR REPLACE FUNCTION public.push_mark(p_sub uuid,p_up_to timestamptz,p_outcome text,p_reason text,p_retry_after integer)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.arc19_caller_check('push_mark');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_mark: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  IF p_outcome NOT IN ('ok','gone','retry','dead') THEN RAISE EXCEPTION 'push_mark: bad outcome'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE id=p_sub AND provider='web') THEN RETURN; END IF;
  PERFORM public.push_record_outcome(p_sub,'web',p_outcome,p_reason);
  IF p_outcome='ok' THEN
    UPDATE public.push_subscriptions SET last_notification_at=p_up_to,last_pushed_at=now(),
      failed_count=0,next_attempt_at=NULL WHERE id=p_sub;
    PERFORM public.push_emit_delivered(p_sub,'web',p_up_to);
  ELSIF p_outcome='gone' THEN DELETE FROM public.push_subscriptions WHERE id=p_sub;
  ELSIF p_outcome='retry' THEN
    UPDATE public.push_subscriptions SET failed_count=failed_count+1,
      next_attempt_at=now() + make_interval(secs => greatest(30,
        least(coalesce(p_retry_after,0),86400), least(3600, 30 * power(2, least(failed_count,6)))::int)),
      dead_letter_at=CASE WHEN failed_count+1>=10 THEN now() ELSE dead_letter_at END
     WHERE id=p_sub;
  ELSE
    UPDATE public.push_subscriptions SET failed_count=failed_count+1,dead_letter_at=now() WHERE id=p_sub;
  END IF;
END $$;

-- Package 23 (FCM/APNs): fingerprint-bound Test Connection gate. The fingerprint
-- covers the exact mobile.features ids/sandbox/project plus a hash of the sealed
-- key, computed inside the database; rotating a key or changing an id invalidates
-- an earlier test. Activation (mobile_push_activation_check, called by the
-- settings save door) requires a fresh (24h) matching successful test; the sender
-- use-gate (mobile_push_test_state) requires a matching successful test.
CREATE OR REPLACE FUNCTION public.mobile_push_fingerprint(p_provider text, p_cfg jsonb)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', p_provider,
    CASE WHEN p_provider='apns' THEN concat_ws('|',
      coalesce(p_cfg->>'push_apns_team_id',''), coalesce(p_cfg->>'push_apns_key_id',''),
      coalesce(p_cfg->>'push_apns_sandbox','false'),
      coalesce(p_cfg->'settings'->'distribution'->>'bundleId',''))
    ELSE coalesce(p_cfg->>'push_fcm_project_id','') END,
    coalesce((SELECT encode(sha256(convert_to(sealed,'UTF8')),'hex')
              FROM public.connect_mobile_push_secrets WHERE provider=p_provider),'')),
    'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.mobile_push_record_test(p_provider text,p_ok boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE cfg jsonb; rec jsonb; fp text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('apns','fcm') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key='mobile.features';
  fp:=public.mobile_push_fingerprint(p_provider, coalesce(cfg,'{}'::jsonb));
  rec:=jsonb_build_object('fingerprint',fp,'ok',coalesce(p_ok,false),
    'at',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('push.mobile.test',jsonb_build_object(p_provider,rec),
    'Package 23: last FCM/APNs Test Connection per provider.',now(),public.app_actor())
  ON CONFLICT(key) DO UPDATE SET value=jsonb_set(public.settings.value,ARRAY[p_provider],rec,true),
    updated_at=clock_timestamp(),updated_by=public.app_actor();
  PERFORM public.log_audit_write('mobile_push_test','setting','push.mobile.test',NULL,
    jsonb_build_object('provider',p_provider,'ok',coalesce(p_ok,false),'fingerprint',fp),btrim(p_reason));
  RETURN rec;
END $$;

CREATE OR REPLACE FUNCTION public.mobile_push_test_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE cfg jsonb; t jsonb; out jsonb:='{}'::jsonb; p text; rec jsonb; fp text;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key='mobile.features';
  SELECT value INTO t FROM public.settings WHERE key='push.mobile.test';
  FOREACH p IN ARRAY ARRAY['apns','fcm'] LOOP
    rec:=coalesce(t->p,'{}'::jsonb);
    fp:=public.mobile_push_fingerprint(p, coalesce(cfg,'{}'::jsonb));
    out:=out||jsonb_build_object(p,jsonb_build_object(
      'ok',coalesce((rec->>'ok')::boolean,false),
      'fingerprint',rec->>'fingerprint','current_fingerprint',fp,
      'matches',(rec->>'fingerprint') IS NOT DISTINCT FROM fp,
      'at',rec->>'at',
      'fresh',coalesce((rec->>'at')::timestamptz,'-infinity'::timestamptz) > now()-interval '24 hours'));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.mobile_push_activation_check(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE cur jsonb; nxt jsonb; t jsonb; p text; en text; rec jsonb; fp text; curfp text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT value INTO cur FROM public.settings WHERE key='mobile.features';
  cur:=coalesce(cur,'{}'::jsonb);
  -- The save value may be partial: overlay it on the stored features.
  nxt:=cur||coalesce(p_value,'{}'::jsonb);
  SELECT value INTO t FROM public.settings WHERE key='push.mobile.test';
  FOREACH p IN ARRAY ARRAY['apns','fcm'] LOOP
    en:='push_'||p||'_enabled';
    IF coalesce((nxt->>en)::boolean,false) THEN
      fp:=public.mobile_push_fingerprint(p,nxt);
      curfp:=public.mobile_push_fingerprint(p,cur);
      IF (NOT coalesce((cur->>en)::boolean,false) OR curfp IS DISTINCT FROM fp)
         AND EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider=p) THEN
        rec:=coalesce(t->p,'{}'::jsonb);
        IF coalesce((rec->>'ok')::boolean,false) IS NOT TRUE
           OR (rec->>'fingerprint') IS DISTINCT FROM fp
           OR coalesce((rec->>'at')::timestamptz,'-infinity'::timestamptz) <= now()-interval '24 hours' THEN
          RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/%","code":"test_connection_required","message":"Save off, run Test Connection on this exact FCM/APNs configuration, then enable."}]}', en;
        END IF;
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok',true);
END $$;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('push.providers','{}'::jsonb,'Packages 60: Expo/OneSignal push provider configuration, OFF by default.',now()),
  ('push.providers.test','{}'::jsonb,'Packages 60: last Expo/OneSignal Test Connection per provider.',now()),
  ('push.vapid.test','{}'::jsonb,'Package 8: last VAPID Test Connection.',now()),
  ('push.mobile.test','{}'::jsonb,'Package 23: last FCM/APNs Test Connection per provider.',now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('push.providers','push','object','{}'::jsonb,'push_provider_save','/settings/alerts/web-push','Expo/OneSignal provider configuration with sealed secrets, OFF by default; enabling requires a fresh fingerprint-bound Test Connection.','packages 8/23/60 (999987)',now(),ARRAY['global'],'{}'::jsonb,'{"control":"json","section":"alerts/web-push","label_en":"Mobile push providers","label_ar":"مزودو إشعارات الجوال","order":60}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/alerts/web-push","en":"Web push settings screen","ar":"شاشة إعدادات دفع الويب"}]'::jsonb),
  ('push.providers.test','push','object','{}'::jsonb,'push_provider_record_test','/settings/alerts/web-push','Last Expo/OneSignal Test Connection fingerprint per provider.','packages 8/23/60 (999987)',now(),ARRAY['global'],'{}'::jsonb,'{"control":"json","section":"alerts/web-push","label_en":"Provider test state","label_ar":"حالة اختبار المزود","order":61}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/alerts/web-push","en":"Web push settings screen","ar":"شاشة إعدادات دفع الويب"}]'::jsonb),
  ('push.vapid.test','push','object','{}'::jsonb,'push_vapid_record_test','/settings/alerts/web-push','Last VAPID Test Connection fingerprint.','packages 8/23/60 (999987)',now(),ARRAY['global'],'{}'::jsonb,'{"control":"json","section":"alerts/web-push","label_en":"VAPID test state","label_ar":"حالة اختبار VAPID","order":62}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/alerts/web-push","en":"Web push settings screen","ar":"شاشة إعدادات دفع الويب"}]'::jsonb),
  ('push.mobile.test','push','object','{}'::jsonb,'mobile_push_record_test','/settings/connect/mobile','Last FCM/APNs Test Connection fingerprint per provider.','packages 8/23/60 (999987)',now(),ARRAY['global'],'{}'::jsonb,'{"control":"json","section":"connect/mobile","label_en":"FCM/APNs test state","label_ar":"حالة اختبار FCM/APNs","order":63}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/admin/settings/connect/mobile","en":"Connect Mobile settings screen","ar":"شاشة إعدادات Connect Mobile"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.push_admin_subscriptions_page(p_limit integer,p_cursor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE lim integer:=greatest(1,least(coalesce(p_limit,50),200)); items jsonb; nxt uuid; total integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT count(*) INTO total FROM public.push_subscriptions WHERE provider='web';
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'id'),'[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('id',s.id,'user_id',s.user_id,'user_name',u.display_name,
      'endpoint_host',split_part(split_part(s.endpoint,'://',2),'/',1),
      'user_agent',s.user_agent,'created_at',s.created_at,
      'last_pushed_at',s.last_pushed_at,'failed_count',s.failed_count) AS x
    FROM public.push_subscriptions s JOIN public.users u ON u.id=s.user_id
    WHERE s.provider='web' AND (p_cursor IS NULL OR s.id>p_cursor)
    ORDER BY s.id LIMIT lim+1) q;
  IF jsonb_array_length(items)>lim THEN
    nxt:=(items->(lim-1)->>'id')::uuid; items:=items-lim;
  END IF;
  RETURN jsonb_build_object('items',items,'next_cursor',nxt,'total',total,'limit',lim);
END $$;


-- Package 8 complete delete (point 5): VAPID config, sealed private key,
-- recorded test and every web subscription; outbox outcomes stay history.
CREATE OR REPLACE FUNCTION public.push_vapid_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.notification_transport_settings WHERE channel='vapid';
  DELETE FROM public.settings WHERE key='push.vapid.test';
  DELETE FROM public.push_subscriptions WHERE provider='web';
  GET DIAGNOSTICS n=ROW_COUNT;
  PERFORM public.log_audit_write('push_vapid_delete','setting','push.vapid',NULL,
    jsonb_build_object('subscriptions_deleted',n),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'provider','web','subscriptions_deleted',n);
END $$;

-- Package 60 OneSignal inbound sync (point 6): prune local rows the provider
-- reports disabled/invalid; signed web_push job only, ids never logged.
CREATE OR REPLACE FUNCTION public.push_onesignal_prune(p_tokens text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint;
BEGIN
  PERFORM public.arc19_caller_check('push_onesignal_prune');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_onesignal_prune: signed web_push job required' USING ERRCODE='insufficient_privilege';
  END IF;
  DELETE FROM public.push_subscriptions
   WHERE provider='onesignal' AND device_token = ANY(coalesce(p_tokens,'{}'::text[]));
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN jsonb_build_object('pruned',n);
END $$;

-- Delivery outcomes report (points 7/9): secret-free outcomes for every push
-- provider from the ONE automation_event_outbox, admin only, cursor-paginated
-- newest first. No parallel delivery-log table exists.
CREATE OR REPLACE FUNCTION public.push_delivery_outcomes_page(
  p_provider text,p_limit integer,p_cursor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE lim integer:=greatest(1,least(coalesce(p_limit,50),200)); items jsonb; nxt uuid; total integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_provider NOT IN ('web','expo','onesignal','apns','fcm') THEN
    RAISE EXCEPTION 'wf:validation_failed:{}';
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'created_at' DESC, x->>'id' DESC),'[]'::jsonb), count(*)
    INTO items, total FROM (
    SELECT jsonb_build_object('id',id,'provider',subject->>'provider',
      'outcome',subject->>'outcome','reason',subject->>'reason',
      'created_at',created_at) AS x
    FROM public.automation_event_outbox
    WHERE source='push' AND event='push_delivery_outcome'
      AND subject->>'provider'=p_provider
      AND (p_cursor IS NULL OR (created_at,id) <
        (SELECT created_at,id FROM public.automation_event_outbox WHERE id=p_cursor))
    ORDER BY created_at DESC, id DESC LIMIT lim+1) s;
  IF total>lim THEN nxt:=(items->(lim-1)->>'id')::uuid; items:=items-lim; END IF;
  RETURN jsonb_build_object('items',items,'next_cursor',nxt,'limit',lim);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'push_subscriptions_owner_change()','push_emit_delivered(uuid,text,timestamptz)',
    'push_record_outcome(uuid,text,text,text)',
    'push_provider_fingerprint(text,text,text,jsonb,text)','push_provider_config_json()',
    'push_provider_save(jsonb,text)','push_provider_record_test(text,text,boolean,text)',
    'push_provider_for_test(text)','push_provider_delete(text,text)',
    'push_vapid_for_test()','push_vapid_record_test(text,boolean,text)','push_vapid_test_state()',
    'push_device_register(text,text,text)','push_device_unregister(text,text)',
    'push_provider_config_for_sender()','push_device_due(integer)',
    'push_device_mark(uuid,timestamptz,text,text,integer)',
    'push_expo_receipt_store(uuid,text)','push_expo_receipts_due(integer)',
    'push_expo_receipt_mark(uuid,text)','push_due(integer)',
    'push_mark(uuid,timestamptz,text,text,integer)',
    'push_provider_subscriptions_json(text,integer,uuid)',
    'mobile_push_fingerprint(text,jsonb)','mobile_push_record_test(text,boolean,text)',
    'mobile_push_test_state()','mobile_push_activation_check(jsonb)',
    'push_admin_subscriptions_page(integer,uuid)','push_vapid_delete(text)',
    'push_onesignal_prune(text[])','push_delivery_outcomes_page(text,integer,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer',f);
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
  END LOOP;
END $$;
