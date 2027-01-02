-- 202701021505_bi_delivery_fingerprint (#3849 audit wave): BI fingerprint binding,
-- field mapping/conflict config, pinned delivery log, Report Center door.
-- Mirror: db/sql/202701021505_bi_delivery_fingerprint.sql (identical).
-- The Test fingerprint is recorded server-side (bi_odata_test_record) and
-- every save/activation/read door in the API requires it to match the exact
-- datasets + sealed-secret fingerprint + mapping/conflict/push config.
-- Deliveries and mapping conflicts land only in automation_event_outbox
-- with deterministic dedupe keys (never clock-derived).
-- Adds no table, no trigger, no role, no permission key.

/** Full config: datasets + mapping/conflict/push + recorded Test fingerprint. */
CREATE OR REPLACE FUNCTION public.bi_odata_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.bi_odata';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'datasets', CASE WHEN jsonb_typeof(v -> 'datasets') = 'array' THEN v -> 'datasets' ELSE '[]'::jsonb END,
    'field_map', CASE WHEN jsonb_typeof(v -> 'field_map') = 'object' THEN v -> 'field_map' ELSE '{}'::jsonb END,
    'conflict_policy', coalesce(v ->> 'conflict_policy', 'manual'),
    'push_url', v -> 'push_url',
    'tested_fingerprint', v -> 'tested_fingerprint',
    'tested_at', v -> 'tested_at');
END $$;

/** State with secret presence/fingerprint + mapping/push/Test state (never the sealed value). */
CREATE OR REPLACE FUNCTION public.bi_odata_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_odata_cfg();
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_odata';
  RETURN jsonb_build_object('datasets', c -> 'datasets',
    'field_map', c -> 'field_map', 'conflict_policy', c -> 'conflict_policy',
    'push_url', c -> 'push_url',
    'tested_fingerprint', c -> 'tested_fingerprint', 'tested_at', c -> 'tested_at',
    'secret_configured', coalesce(s.value ->> 'secret_enc', '') <> '',
    'secret_fingerprint', s.value -> 'secret_fingerprint',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.bi_odata'), 'can_edit', true);
END $$;

/** Record a successful Test against its exact fingerprint (admin door). */
CREATE OR REPLACE FUNCTION public.bi_odata_test_record(p_fingerprint text, p_ok boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  IF p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wfe_err1('/fingerprint', 'invalid', 'A Test fingerprint.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_odata', '{"datasets": []}'::jsonb,
          'OData dataset allowlist of the BI feed (9789): empty exposes nothing.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_odata' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'integrations.bi_odata';
  UPDATE public.settings SET value = coalesce(cur, '{}'::jsonb) || jsonb_build_object(
      'tested_fingerprint', CASE WHEN p_ok THEN to_jsonb(p_fingerprint) ELSE 'null'::jsonb END,
      'tested_at', CASE WHEN p_ok THEN to_jsonb(clock_timestamp()) ELSE 'null'::jsonb END),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_odata';
  RETURN public.bi_odata_state();
END $$;

/** Mapping/conflict/push config save (admin, reason, audited). OFF by default:
 *  empty field_map, manual policy, no push_url until the admin sets them. */
CREATE OR REPLACE FUNCTION public.bi_odata_config_save(
  p_field_map jsonb, p_policy text, p_push_url text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_field_map IS NULL OR jsonb_typeof(p_field_map) <> 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_field_map)) > 100 THEN
    PERFORM public.wfe_err1('/field_map', 'invalid', 'A field map of at most 100 renames.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(p_field_map) e
             WHERE e.key !~ '^[A-Za-z][A-Za-z0-9_]{0,80}$'
                OR e.value !~ '^[A-Za-z][A-Za-z0-9_]{0,80}$') THEN
    PERFORM public.wfe_err1('/field_map', 'invalid', 'Field names are plain identifiers.');
  END IF;
  IF p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN
    PERFORM public.wfe_err1('/conflict_policy', 'invalid', 'manual, external_wins or local_wins.');
  END IF;
  IF p_push_url IS NOT NULL AND (p_push_url !~ '^https://[^/@\s]+(/[^@\s]*)?$'
     OR char_length(p_push_url) > 500) THEN
    PERFORM public.wfe_err1('/push_url', 'invalid', 'An https URL without credentials.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_odata', '{"datasets": []}'::jsonb,
          'OData dataset allowlist of the BI feed (9789): empty exposes nothing.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_odata' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'integrations.bi_odata';
  UPDATE public.settings SET value = coalesce(cur, '{}'::jsonb) || jsonb_build_object(
      'field_map', p_field_map, 'conflict_policy', p_policy,
      'push_url', CASE WHEN p_push_url IS NULL THEN 'null'::jsonb ELSE to_jsonb(p_push_url) END),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_odata';
  res := public.bi_odata_state();
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts)
  VALUES ('bi_odata:config:' || md5(p_field_map::text || p_policy || coalesce(p_push_url, '')),
    'bi_odata', 'config_updated',
    jsonb_build_object('conflict_policy', p_policy, 'push_configured', p_push_url IS NOT NULL),
    public.automation_event_subject_key('bi_odata', 'config_updated', '{}'::jsonb), 'done', 0)
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = clock_timestamp();
  PERFORM public.log_audit_write('bi_odata_config_update', 'setting', 'integrations.bi_odata',
    jsonb_build_object('conflict_policy', cur -> 'conflict_policy'),
    jsonb_build_object('conflict_policy', p_policy, 'push_configured', p_push_url IS NOT NULL),
    btrim(p_reason));
  RETURN res;
END $$;

/** One delivery outcome on the one outbox: pending (retryable), done, or
 *  dead (DLQ after the bounded retries). Dedupe is caller-computed and
 *  deterministic over push_url + event + config fingerprint. */
CREATE OR REPLACE FUNCTION public.bi_delivery_record(
  p_dedupe text, p_event text, p_status text, p_attempts integer,
  p_error text, p_subject jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.bi_feed_require_admin();
  IF p_dedupe IS NULL OR char_length(p_dedupe) > 240
     OR p_event !~ '^[a-z][a-z0-9_]{0,60}$'
     OR p_status NOT IN ('pending', 'done', 'dead')
     OR p_attempts IS NULL OR p_attempts < 0 OR p_attempts > 100 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, last_error)
  VALUES (p_dedupe, 'bi_odata', p_event, coalesce(p_subject, '{}'::jsonb),
    public.automation_event_subject_key('bi_odata', p_event, coalesce(p_subject, '{}'::jsonb)),
    p_status, p_attempts, p_error)
  ON CONFLICT (dedupe_key) DO UPDATE SET status = EXCLUDED.status,
    attempts = EXCLUDED.attempts, last_error = EXCLUDED.last_error,
    subject = EXCLUDED.subject, updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', p_status, 'attempts', p_attempts);
END $$;

/** A mapping conflict seen on a read: queued once per dataset+conflict set
 *  for manual resolution (deterministic dedupe), never silently dropped. */
CREATE OR REPLACE FUNCTION public.bi_mapping_conflict_record(
  p_dataset text, p_conflicts jsonb, p_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.]{0,100}$'
     OR p_conflicts IS NULL OR jsonb_typeof(p_conflicts) <> 'array'
     OR p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts)
  VALUES ('bi_odata:mapping_conflict:' || md5(p_dataset || p_conflicts::text || p_policy),
    'bi_odata', 'mapping_conflict',
    jsonb_build_object('dataset', p_dataset, 'conflicts', p_conflicts, 'policy', p_policy),
    public.automation_event_subject_key('bi_odata', 'mapping_conflict',
      jsonb_build_object('dataset', p_dataset)),
    CASE WHEN p_policy = 'manual' THEN 'pending' ELSE 'done' END, 0)
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'queued', p_policy = 'manual');
END $$;

/** Report Center door: BI OData overview counts only, no secret, no payload.
 *  The API gates it behind the dashboard view right like other sources. */
CREATE OR REPLACE FUNCTION public.bi_report_center_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.bi_odata_cfg(); v_pending int := 0; v_dead int := 0;
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE status = 'pending'),
           count(*) FILTER (WHERE status = 'dead')
      INTO v_pending, v_dead
      FROM public.automation_event_outbox WHERE source = 'bi_odata';
  END IF;
  RETURN jsonb_build_object('key', 'connector_bi_odata',
    'label_en', 'BI / Power BI / OData', 'label_ar', 'ذكاء الأعمال وPower BI وOData',
    'datasets', c -> 'datasets', 'conflict_policy', c -> 'conflict_policy',
    'push_configured', (c ->> 'push_url') IS NOT NULL,
    'pending', v_pending, 'dead_letters', v_dead,
    'outbox', 'automation_event_outbox');
END $$;

/** Full delete with a deterministic dedupe over the config being removed. */
CREATE OR REPLACE FUNCTION public.bi_odata_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int; v_old jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  SELECT value INTO v_old FROM public.settings WHERE key = 'integrations.bi_odata';
  DELETE FROM public.settings WHERE key = 'integrations.bi_odata';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts)
  VALUES ('bi_odata:delete:' || md5(coalesce(v_old::text, '') || btrim(p_reason)),
    'bi_odata', 'connection_deleted',
    jsonb_build_object('rows_deleted', v_deleted),
    public.automation_event_subject_key('bi_odata', 'connection_deleted', '{}'::jsonb), 'done', 0)
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = clock_timestamp();
  PERFORM public.log_audit_write('bi_odata_delete', 'setting', 'integrations.bi_odata',
    '{}'::jsonb, jsonb_build_object('rows_deleted', v_deleted), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'rows_deleted', v_deleted);
END
$$;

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
  VALUES ('bi_odata:secret:' || md5(coalesce(p_fingerprint, 'cleared') || coalesce(cur -> 'datasets', '[]'::jsonb)::text), 'bi_odata', 'secret_updated',
    jsonb_build_object('secret_configured', coalesce(p_secret_enc, '') <> ''),
    public.automation_event_subject_key('bi_odata', 'secret_updated', '{}'::jsonb), 'done', 0)
  ON CONFLICT (dedupe_key) DO UPDATE SET updated_at = clock_timestamp();
  PERFORM public.log_audit_write('bi_odata_secret_update', 'setting', 'integrations.bi_odata',
    jsonb_build_object('secret_configured', coalesce(cur ->> 'secret_enc', '') <> ''),
    jsonb_build_object('secret_configured', coalesce(p_secret_enc, '') <> '',
      'secret_fingerprint', p_fingerprint), btrim(p_reason));
  RETURN public.bi_odata_state();
END $$;


/** Read-side state for the OData door (token owner, not admin): the sealed
 *  envelope stays server-side; the API unseals it to verify the secret and
 *  the recorded Test fingerprint before serving any exposed dataset. */
CREATE OR REPLACE FUNCTION public.bi_odata_read_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_odata_cfg();
BEGIN
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_odata';
  RETURN c || jsonb_build_object(
    'secret_enc', coalesce(s.value ->> 'secret_enc', ''),
    'secret_fingerprint', s.value -> 'secret_fingerprint');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_odata_cfg()', 'bi_odata_read_state()', 'bi_odata_secret_save(text,text,text)', 'bi_odata_state()',
      'bi_odata_test_record(text,boolean)',
      'bi_odata_config_save(jsonb,text,text,text)',
      'bi_delivery_record(text,text,text,integer,text,jsonb)',
      'bi_mapping_conflict_record(text,jsonb,text)',
      'bi_report_center_json()', 'bi_odata_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
