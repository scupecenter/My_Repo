-- 202701021504_bi_audit_completion (#3849 audit): BI package completion.
-- Mirror: db/sql/202701021504_bi_audit_completion.sql (identical).
-- Full delete (not row blanking), Report Center door, one-outbox delivery log,
-- FORCE RLS on the outbox, registry OFF Arabic/English, sealed secret
-- (secret_enc, secret vault 9991, never returned), Test fingerprint state,
-- dataset-key shape enforced in the door, secret preserved across saves.

/** Full delete: removes the BI OData setting row itself (guarded door only). */
CREATE OR REPLACE FUNCTION public.bi_odata_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.settings WHERE key = 'integrations.bi_odata';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts)
  VALUES ('bi_odata:delete:' || md5(clock_timestamp()::text), 'bi_odata', 'connection_deleted',
    jsonb_build_object('rows_deleted', v_deleted),
    public.automation_event_subject_key('bi_odata', 'connection_deleted', '{}'::jsonb), 'done', 0)
  ON CONFLICT (dedupe_key) DO NOTHING;
  PERFORM public.log_audit_write('bi_odata_delete', 'setting', 'integrations.bi_odata',
    '{}'::jsonb, jsonb_build_object('rows_deleted', v_deleted), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'rows_deleted', v_deleted);
END
$$;

/** Report Center door: dataset count + outbox pending/dead for BI. */
CREATE OR REPLACE FUNCTION public.bi_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg jsonb := public.bi_odata_cfg(); v_pending int := 0; v_dead int := 0;
BEGIN
  PERFORM public.bi_feed_require_admin();
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE status = 'pending'),
           count(*) FILTER (WHERE status = 'dead')
      INTO v_pending, v_dead
      FROM public.automation_event_outbox WHERE source = 'bi_odata';
  END IF;
  RETURN jsonb_build_object('key', 'connector_bi_odata', 'tab', 3,
    'label_en', 'BI / Power BI / OData', 'label_ar', 'ذكاء الأعمال وPower BI وOData',
    'datasets', v_cfg -> 'datasets', 'pending', v_pending, 'dead_letters', v_dead,
    'outbox', 'automation_event_outbox');
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_odata_delete(text)', 'bi_report_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.bi_odata_delete(text), public.bi_report_json() TO sham_app;
  END IF;
END $$;

ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;

/** State with secret presence/fingerprint only (never the sealed value). */
CREATE OR REPLACE FUNCTION public.bi_odata_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_odata_cfg();
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_odata';
  RETURN jsonb_build_object('datasets', c -> 'datasets',
    'secret_configured', coalesce(s.value ->> 'secret_enc', '') <> '',
    'secret_fingerprint', s.value -> 'secret_fingerprint',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.bi_odata'), 'can_edit', true);
END $$;

/** Service-only sealed-secret read for the Test-connection unseal check. */
CREATE OR REPLACE FUNCTION public.bi_odata_secret_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.bi_odata';
  RETURN jsonb_build_object('secret_enc', coalesce(v ->> 'secret_enc', ''),
    'secret_fingerprint', v -> 'secret_fingerprint');
END $$;

/** Sealed-secret save/clear: envelope + fingerprint only, audited by presence. */
CREATE OR REPLACE FUNCTION public.bi_odata_secret_save(p_secret_enc text, p_fingerprint text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_odata', '{"datasets": []}'::jsonb,
          'OData dataset allowlist of the BI feed (9789, logical odata.datasets): empty exposes nothing. Changed only through bi_odata_settings_save.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_odata' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'integrations.bi_odata';
  UPDATE public.settings SET value = coalesce(cur, '{}'::jsonb) || jsonb_build_object(
      'datasets', coalesce(cur -> 'datasets', '[]'::jsonb),
      'secret_enc', coalesce(p_secret_enc, ''),
      'secret_fingerprint', CASE WHEN coalesce(p_secret_enc, '') = '' THEN 'null'::jsonb ELSE to_jsonb(p_fingerprint) END),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_odata';
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts)
  VALUES ('bi_odata:secret:' || md5(clock_timestamp()::text), 'bi_odata', 'secret_updated',
    jsonb_build_object('secret_configured', coalesce(p_secret_enc, '') <> ''),
    public.automation_event_subject_key('bi_odata', 'secret_updated', '{}'::jsonb), 'done', 0)
  ON CONFLICT (dedupe_key) DO NOTHING;
  PERFORM public.log_audit_write('bi_odata_secret_update', 'setting', 'integrations.bi_odata',
    jsonb_build_object('secret_configured', coalesce(cur ->> 'secret_enc', '') <> ''),
    jsonb_build_object('secret_configured', coalesce(p_secret_enc, '') <> '',
      'secret_fingerprint', p_fingerprint), btrim(p_reason));
  RETURN public.bi_odata_state();
END $$;

/** Dataset save: key shape enforced here too; sealed secret preserved. */
CREATE OR REPLACE FUNCTION public.bi_odata_settings_save(p_datasets jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; old jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_datasets IS NULL OR jsonb_typeof(p_datasets) <> 'array' THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'A list of dataset keys.');
  END IF;
  IF jsonb_array_length(p_datasets) > 200 THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'At most 200 dataset keys.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_datasets) x
             WHERE btrim(x) = '' OR char_length(x) > 100
                OR x !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$') THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'A dataset key is a plain dotted identifier like reports.weekly_status.');
  END IF;
  IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_datasets) x) <> jsonb_array_length(p_datasets) THEN
    PERFORM public.wfe_err1('/datasets', 'invalid', 'Every dataset key appears once.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_odata', '{"datasets": []}'::jsonb,
          'OData dataset allowlist of the BI feed (9789, logical odata.datasets): empty exposes nothing. Changed only through bi_odata_settings_save.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_odata' FOR UPDATE;
  SELECT value INTO old FROM public.settings WHERE key = 'integrations.bi_odata';
  cur := public.bi_odata_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM jsonb_array_elements_text(cur -> 'datasets') x)
       = (SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) FROM jsonb_array_elements_text(p_datasets) x) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the OData dataset settings in force.'));
  END IF;
  UPDATE public.settings SET value = coalesce(old, '{}'::jsonb) || jsonb_build_object('datasets', p_datasets),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_odata';
  res := public.bi_odata_state();
  PERFORM public.log_audit_write('bi_odata_update', 'setting', 'integrations.bi_odata',
    jsonb_build_object('datasets', cur -> 'datasets', 'version', cur -> 'version'),
    jsonb_build_object('datasets', res -> 'datasets', 'version', res -> 'version'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_odata_state()', 'bi_odata_secret_state()',
      'bi_odata_secret_save(text,text,text)', 'bi_odata_settings_save(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
