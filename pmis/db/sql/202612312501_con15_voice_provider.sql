-- 202612312501_con15_voice_provider (CON-15): the local and external voice
-- providers stop being empty options. Settings > Screens > Voice carries the
-- provider URL, model, sealed-key reference, language and the data-residency
-- switch; the Settings test sends a short sample; a saved voice note enqueues
-- the durable voice_transcribe job and the transcript lands through the same
-- voice_transcript_set door a typed transcript uses. voice.provider ships OFF
-- and external sending ships OFF. Depends CON-01 (pushed).
-- Mirror: apps/api/prisma/migrations/202612312501_con15_voice_provider/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.voice_transcribe_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid REFERENCES public.voice_notes(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('local','external')),
  model text NOT NULL DEFAULT '',
  action text NOT NULL CHECK (action IN ('test','transcribe')),
  state text NOT NULL CHECK (state IN ('ok','failed')),
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS voice_transcribe_runs_note_idx
  ON public.voice_transcribe_runs (note_id, created_at DESC);

-- The provider fields join voice.config with safe defaults: browser provider,
-- no URL, no model, no key reference, audio stays in the installation.
CREATE OR REPLACE FUNCTION public.voice_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version": 0, "enabled": false, "max_seconds": 120, "max_mb": 10, "retention_days": null, "transcript": true, "dictation_enabled": false, "commands_enabled": false, "tts_enabled": false, "language": "auto", "dialect": "ar-LY", "tts_rate": 1, "provider": "browser", "provider_url": "", "provider_model": "", "provider_key_ref": "", "provider_language": "auto", "data_residency": "in_country_only", "raw_retention_days": 0, "emergency_stop": false}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'voice.config'), '{}'::jsonb) $$;

CREATE OR REPLACE FUNCTION public.voice_provider_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('voice.provider');
BEGIN
  RETURN '{"enabled":false,"external_send_enabled":false}'::jsonb || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.voice_provider_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- One run row is the evidence of every test and every transcription.
CREATE OR REPLACE FUNCTION public.voice_transcribe_run_record(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: run evidence door; the caller already passed the provider gate.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.voice_transcribe_runs (note_id, provider, model, action, state, detail)
  VALUES (nullif(p ->> 'note_id','')::uuid, p ->> 'provider', coalesce(p ->> 'model',''),
          p ->> 'action', p ->> 'state', left(coalesce(p ->> 'detail',''), 500))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'state', p ->> 'state');
END $$;

CREATE OR REPLACE FUNCTION public.voice_provider_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door for the Voice settings screen.
BEGIN
  PERFORM public.voice_provider_gate(false);
  RETURN jsonb_build_object(
    'cfg', public.voice_provider_cfg(),
    'provider', (SELECT jsonb_build_object(
        'provider', c ->> 'provider', 'provider_url', c ->> 'provider_url',
        'provider_model', c ->> 'provider_model',
        'provider_key_set', coalesce(c ->> 'provider_key_ref','') <> '',
        'provider_language', c ->> 'provider_language',
        'data_residency', c ->> 'data_residency')
      FROM (SELECT public.voice_cfg() AS c) x),
    'runs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.voice_transcribe_runs ORDER BY created_at DESC LIMIT 50) x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'tests_ok', (SELECT count(*) FROM public.voice_transcribe_runs WHERE action = 'test' AND state = 'ok'),
      'transcribed', (SELECT count(*) FROM public.voice_transcribe_runs WHERE action = 'transcribe' AND state = 'ok'),
      'failed', (SELECT count(*) FROM public.voice_transcribe_runs WHERE state = 'failed')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_transcribe_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('voice.provider','voice','object',
   '{"enabled":false,"external_send_enabled":false}'::jsonb,
   NULL,'/settings/screens/voice',
   'Local/external speech provider switch. OFF by default; external sending OFF by default. Provider URL, model, sealed-key reference, language and data residency live in voice.config.',
   '202612312501 CON-15',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"screens/voice","label_en":"Voice provider","label_ar":"مزوّد الصوت","order":101}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/voice","en":"Voice settings screen","ar":"شاشة إعدادات الصوت"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['voice_provider_cfg()','voice_provider_gate(boolean)','voice_transcribe_run_record(jsonb,text)','voice_provider_dashboard_json()'] LOOP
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

-- voice_config_set learns the provider fields; every other rule is unchanged.
CREATE OR REPLACE FUNCTION public.voice_config_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; c jsonb; n integer; f text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('voice.config', '{"version": 0}'::jsonb, 'Voice notes', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'voice.config' FOR UPDATE;
  bef := public.voice_cfg();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the setting must be an object' USING ERRCODE = 'check_violation'; END IF;
  c := bef;
  FOREACH f IN ARRAY ARRAY['enabled','transcript','dictation_enabled','commands_enabled','tts_enabled','emergency_stop'] LOOP
    IF p_cfg ? f THEN
      IF jsonb_typeof(p_cfg -> f) <> 'boolean' THEN RAISE EXCEPTION '% is true or false', f USING ERRCODE = 'check_violation'; END IF;
      c := c || jsonb_build_object(f, p_cfg -> f);
    END IF;
  END LOOP;
  IF p_cfg ? 'max_seconds' THEN
    n := CASE WHEN (p_cfg ->> 'max_seconds') ~ '^[0-9]{1,3}$' THEN (p_cfg ->> 'max_seconds')::integer END;
    IF n IS NULL OR n NOT BETWEEN 10 AND 600 THEN RAISE EXCEPTION 'max_seconds is 10 to 600' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('max_seconds', n);
  END IF;
  IF p_cfg ? 'max_mb' THEN
    n := CASE WHEN (p_cfg ->> 'max_mb') ~ '^[0-9]{1,2}$' THEN (p_cfg ->> 'max_mb')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 25 THEN RAISE EXCEPTION 'max_mb is 1 to 25' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('max_mb', n);
  END IF;
  IF p_cfg ? 'retention_days' THEN
    IF jsonb_typeof(p_cfg -> 'retention_days') = 'null' THEN
      c := c || jsonb_build_object('retention_days', NULL);
    ELSE
      n := CASE WHEN (p_cfg ->> 'retention_days') ~ '^[0-9]{2,4}$' THEN (p_cfg ->> 'retention_days')::integer END;
      IF n IS NULL OR n NOT BETWEEN 30 AND 3650 THEN RAISE EXCEPTION 'retention_days is null (keep for ever) or 30 to 3650' USING ERRCODE = 'check_violation'; END IF;
      c := c || jsonb_build_object('retention_days', n);
    END IF;
  END IF;
  IF p_cfg ? 'language' THEN
    IF (p_cfg ->> 'language') NOT IN ('auto', 'ar', 'en') THEN RAISE EXCEPTION 'language is auto, ar or en' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('language', p_cfg ->> 'language'); END IF;
  IF p_cfg ? 'dialect' THEN
    IF (p_cfg ->> 'dialect') !~ '^[a-z]{2}(-[A-Z]{2})?$' THEN RAISE EXCEPTION 'dialect is a language tag like ar-LY' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('dialect', p_cfg ->> 'dialect'); END IF;
  IF p_cfg ? 'provider' THEN
    IF (p_cfg ->> 'provider') NOT IN ('browser', 'local', 'external') THEN RAISE EXCEPTION 'provider is browser, local or external' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('provider', p_cfg ->> 'provider'); END IF;
  IF p_cfg ? 'provider_url' THEN
    IF length(p_cfg ->> 'provider_url') > 500 OR (p_cfg ->> 'provider_url' <> '' AND p_cfg ->> 'provider_url' !~ '^https?://') THEN
      RAISE EXCEPTION 'provider_url is an http or https URL' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('provider_url', p_cfg ->> 'provider_url'); END IF;
  IF p_cfg ? 'provider_model' THEN
    IF length(p_cfg ->> 'provider_model') > 120 THEN RAISE EXCEPTION 'provider_model is at most 120 characters' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('provider_model', p_cfg ->> 'provider_model'); END IF;
  IF p_cfg ? 'provider_key_ref' THEN
    IF p_cfg ->> 'provider_key_ref' <> '' AND p_cfg ->> 'provider_key_ref' !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$' THEN
      RAISE EXCEPTION 'provider_key_ref is a sealed-key reference name, never the key itself' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('provider_key_ref', p_cfg ->> 'provider_key_ref'); END IF;
  IF p_cfg ? 'provider_language' THEN
    IF p_cfg ->> 'provider_language' !~ '^(auto|[a-z]{2}(-[A-Z]{2})?)$' THEN
      RAISE EXCEPTION 'provider_language is auto or a language tag like ar-LY' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('provider_language', p_cfg ->> 'provider_language'); END IF;
  IF p_cfg ? 'data_residency' THEN
    IF (p_cfg ->> 'data_residency') NOT IN ('in_country_only', 'external_allowed') THEN
      RAISE EXCEPTION 'data_residency is in_country_only or external_allowed' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('data_residency', p_cfg ->> 'data_residency'); END IF;
  IF (c ->> 'provider') = 'external' AND (c ->> 'data_residency') <> 'external_allowed' THEN
    RAISE EXCEPTION 'an external provider needs data_residency external_allowed' USING ERRCODE = 'check_violation'; END IF;
  IF p_cfg ? 'tts_rate' THEN
    IF jsonb_typeof(p_cfg -> 'tts_rate') <> 'number' OR (p_cfg ->> 'tts_rate')::numeric NOT BETWEEN 0.5 AND 2 THEN RAISE EXCEPTION 'tts_rate is 0.5 to 2' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('tts_rate', (p_cfg ->> 'tts_rate')::numeric); END IF;
  IF p_cfg ? 'raw_retention_days' THEN
    n := CASE WHEN (p_cfg ->> 'raw_retention_days') ~ '^[0-9]{1,4}$' THEN (p_cfg ->> 'raw_retention_days')::integer END;
    IF n IS NULL OR n NOT BETWEEN 0 AND 3650 THEN RAISE EXCEPTION 'raw_retention_days is 0 (never keep dictation audio) to 3650' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('raw_retention_days', n); END IF;
  c := c || jsonb_build_object('version', (bef ->> 'version')::integer + 1);
  UPDATE public.settings SET value = c, updated_at = now() WHERE key = 'voice.config';
  PERFORM public.log_audit_write('voice_config_update', 'setting', 'voice.config', bef, c, p_reason);
  RETURN c;
END $$;
