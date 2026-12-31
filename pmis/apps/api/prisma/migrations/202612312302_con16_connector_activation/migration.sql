-- 202612312302_con16_connector_activation (CON-16): one activation path for
-- all connectors. Enable requires a passed test of the same config hash
-- under 24 hours old (server rule, every connector — no weaker per-connector
-- gate), Enable turns the matching job on in the same transaction, missing
-- job rows are seeded OFF, secret_expires_at is a required date with 30/7-day
-- warnings, and a weekly automatic test job is seeded OFF.
-- Mirror: db/sql/202612312302_con16_connector_activation.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.connector_activation_tests (
  connector_key text PRIMARY KEY,
  config_hash text NOT NULL CHECK (config_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('ok','failed','unreachable')),
  detail text,
  tested_at timestamptz NOT NULL DEFAULT now(),
  tested_by uuid);
CREATE TABLE IF NOT EXISTS public.connector_secret_expiry (
  connector_key text PRIMARY KEY,
  secret_expires_at date NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid);
ALTER TABLE public.connector_activation_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connector_activation_tests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.connector_secret_expiry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connector_secret_expiry FORCE ROW LEVEL SECURITY;
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['connector_activation_tests','connector_secret_expiry'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

-- Record a test result against the exact config hash it proved.
CREATE OR REPLACE FUNCTION public.connector_test_record_hash(
  p_key text, p_hash text, p_status text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings test door; EXECUTE revoked from PUBLIC below.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.connector_activation_tests
    (connector_key, config_hash, status, detail, tested_at, tested_by)
  VALUES (p_key, p_hash, p_status, left(p_detail, 1000), now(), public.app_actor())
  ON CONFLICT (connector_key) DO UPDATE SET
    config_hash = EXCLUDED.config_hash, status = EXCLUDED.status,
    detail = EXCLUDED.detail, tested_at = now(), tested_by = EXCLUDED.tested_by;
  RETURN jsonb_build_object('key', p_key, 'config_hash', p_hash, 'status', p_status);
END $$;

-- The one gate verdict, identical for every connector.
CREATE OR REPLACE FUNCTION public.connector_enable_gate(p_key text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings read door; EXECUTE revoked from PUBLIC below.
DECLARE r public.connector_activation_tests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.connector_activation_tests WHERE connector_key = p_key;
  IF NOT FOUND OR r.status <> 'ok' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'no_passed_test'); END IF;
  IF r.config_hash <> p_hash THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'config_changed_since_test',
      'tested_at', r.tested_at); END IF;
  IF r.tested_at < now() - interval '24 hours' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'test_too_old',
      'tested_at', r.tested_at); END IF;
  RETURN jsonb_build_object('allowed', true, 'tested_at', r.tested_at);
END $$;

-- Enable's job switch in the same transaction as the gate check: the gate is
-- re-checked inside this door, so no caller can turn a loop on without a
-- fresh passed test of the current config. Disable stops the job.
CREATE OR REPLACE FUNCTION public.connector_enable_with_job(
  p_key text, p_hash text, p_job_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings activation door; EXECUTE revoked from PUBLIC.
DECLARE gate jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  gate := public.connector_enable_gate(p_key, p_hash);
  IF NOT coalesce((gate ->> 'allowed')::boolean, false) THEN
    RAISE EXCEPTION 'connector % cannot be enabled: %', p_key, gate ->> 'reason'
      USING ERRCODE = 'validation_failed';
  END IF;
  IF p_job_code IS NOT NULL AND to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active)
    VALUES (p_job_code, p_key || ' loop', 'حلقة ' || p_key, 'minutes', true)
    ON CONFLICT (code) DO UPDATE SET is_active = true;
  END IF;
  PERFORM public.log_audit_write('connector_enabled_with_job', 'connector', p_key,
    NULL, jsonb_build_object('job_code', p_job_code, 'config_hash', p_hash), p_reason);
  RETURN jsonb_build_object('key', p_key, 'job_code', p_job_code, 'job_active', true,
    'gate', gate);
END $$;

CREATE OR REPLACE FUNCTION public.connector_disable_job(
  p_key text, p_job_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings activation door; EXECUTE revoked from PUBLIC.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_job_code IS NOT NULL AND to_regclass('public.job_registry') IS NOT NULL THEN
    UPDATE public.job_registry SET is_active = false WHERE code = p_job_code;
  END IF;
  PERFORM public.log_audit_write('connector_disabled_job', 'connector', p_key,
    NULL, jsonb_build_object('job_code', p_job_code), p_reason);
  RETURN jsonb_build_object('key', p_key, 'job_code', p_job_code, 'job_active', false);
END $$;

-- secret_expires_at: required date, saved from Settings (never env/SQL).
CREATE OR REPLACE FUNCTION public.connector_secret_expiry_save(
  p_key text, p_expires date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings door; EXECUTE revoked from PUBLIC below.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_expires IS NULL THEN
    RAISE EXCEPTION 'secret_expires_at is a required date' USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.connector_secret_expiry (connector_key, secret_expires_at, updated_by)
  VALUES (p_key, p_expires, public.app_actor())
  ON CONFLICT (connector_key) DO UPDATE SET
    secret_expires_at = EXCLUDED.secret_expires_at, updated_at = now(),
    updated_by = EXCLUDED.updated_by;
  RETURN jsonb_build_object('key', p_key, 'secret_expires_at', p_expires,
    'warning', CASE WHEN p_expires < current_date THEN 'expired'
                    WHEN p_expires <= current_date + 7 THEN 'warn_7d'
                    WHEN p_expires <= current_date + 30 THEN 'warn_30d'
                    ELSE 'ok' END);
END $$;

-- One screen data: state, last test/success, secret expiry + warning, and
-- queue / dead-letter counts when the outbox table is present.
CREATE OR REPLACE FUNCTION public.connector_activation_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings read door; EXECUTE revoked from PUBLIC below.
DECLARE items jsonb; queue jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF to_regclass('public.automation_outbox') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_object_agg(channel, jsonb_build_object(
        'pending', pending, 'dead', dead)), '{}'::jsonb) FROM (
      SELECT channel,
        count(*) FILTER (WHERE status = 'pending') AS pending,
        count(*) FILTER (WHERE status IN ('dead','failed')) AS dead
      FROM public.automation_outbox GROUP BY channel) s$q$ INTO queue;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key', t.connector_key, 'test_status', t.status, 'tested_at', t.tested_at,
      'last_success_at', CASE WHEN t.status = 'ok' THEN t.tested_at END,
      'weekly_test_due', t.tested_at < now() - interval '7 days',
      'secret_expires_at', e.secret_expires_at,
      'expiry_warning', CASE WHEN e.secret_expires_at IS NULL THEN 'missing'
        WHEN e.secret_expires_at < current_date THEN 'expired'
        WHEN e.secret_expires_at <= current_date + 7 THEN 'warn_7d'
        WHEN e.secret_expires_at <= current_date + 30 THEN 'warn_30d' ELSE 'ok' END,
      'queue', coalesce(queue -> t.connector_key, '{"pending":0,"dead":0}'::jsonb))
      ORDER BY t.connector_key), '[]'::jsonb) INTO items
    FROM public.connector_activation_tests t
    LEFT JOIN public.connector_secret_expiry e ON e.connector_key = t.connector_key;
  RETURN jsonb_build_object('items', items, 'checked_at', now());
END $$;

-- Replay: dead letters for one connector go back to pending, audited.
CREATE OR REPLACE FUNCTION public.connector_dead_letter_replay(
  p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings door; EXECUTE revoked from PUBLIC below.
DECLARE n int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF to_regclass('public.automation_outbox') IS NOT NULL THEN
    EXECUTE 'UPDATE public.automation_outbox SET status = ''pending''
              WHERE channel = $1 AND status IN (''dead'',''failed'')' USING p_key;
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  PERFORM public.log_audit_write('connector_dead_letter_replay', 'connector', p_key,
    NULL, jsonb_build_object('replayed', n), p_reason);
  RETURN jsonb_build_object('key', p_key, 'replayed', n);
END $$;

-- Seed the missing job rows, every one OFF until its connector is enabled
-- through the gate above; weekly automatic test likewise OFF.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('connector_weekly_test','Connector weekly test','الاختبار الأسبوعي للموصلات','weekly',false),
      ('teams_dispatch','Teams dispatch','إرسال Teams','minutes',false),
      ('slack_dispatch','Slack dispatch','إرسال Slack','minutes',false),
      ('jira_sync','Jira sync','مزامنة Jira','minutes',false),
      ('erp_sync','ERP sync','مزامنة ERP','minutes',false),
      ('mailbox_sync','Mailbox automatic sync','المزامنة التلقائية للبريد','minutes',false),
      ('itsm_sync','ServiceNow/Zendesk sync','مزامنة ServiceNow/Zendesk','minutes',false),
      ('connector_retry','Connector retry','إعادة محاولة الموصلات','minutes',false),
      ('inbound_pull','Inbound pull','السحب الوارد','minutes',false),
      ('om_connector','O&M connector ingest','استقبال موصلات التشغيل والصيانة','minutes',false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'connector_test_record_hash(text,text,text,text,text)',
    'connector_enable_gate(text,text)',
    'connector_enable_with_job(text,text,text,text)',
    'connector_disable_job(text,text,text)',
    'connector_secret_expiry_save(text,date,text)',
    'connector_activation_overview()',
    'connector_dead_letter_replay(text,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
