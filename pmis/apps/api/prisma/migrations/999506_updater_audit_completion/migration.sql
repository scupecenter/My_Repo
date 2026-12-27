-- 999506_updater_audit_completion (#3345 audit): one outbox, full delete, FORCE RLS.
-- Mirror: db/sql/999506_updater_audit_completion.sql (identical).

/** Updater delivery log/DLQ on the one automation_event_outbox. */
CREATE OR REPLACE FUNCTION public.updater_outbox_record(
  p_event text, p_dedupe text, p_status text, p_attempt int, p_error text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_status NOT IN ('pending', 'done', 'dead') THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
     available_at, processed_at)
  VALUES (left(p_dedupe, 240), 'updater_support', left(p_event, 120),
    jsonb_build_object('attempt', p_attempt),
    public.automation_event_subject_key('updater_support', p_event, '{}'::jsonb),
    p_status, greatest(0, p_attempt), left(p_error, 500),
    CASE WHEN p_status = 'pending'
      THEN clock_timestamp() + make_interval(secs => least(3600, 30 * power(2, greatest(0, p_attempt - 1))::int))
      ELSE clock_timestamp() END,
    CASE WHEN p_status IN ('done', 'dead') THEN clock_timestamp() ELSE NULL END)
  ON CONFLICT (dedupe_key) DO UPDATE SET status = EXCLUDED.status,
    attempts = EXCLUDED.attempts, last_error = EXCLUDED.last_error,
    available_at = EXCLUDED.available_at, processed_at = EXCLUDED.processed_at,
    updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', p_status, 'outbox', 'automation_event_outbox');
END
$$;

/** Full delete: removes the updater/marketplace setting row itself. */
CREATE OR REPLACE FUNCTION public.updater_settings_delete(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int;
BEGIN
  IF p_key NOT IN ('updater.feed', 'marketplace.remote_catalog') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  DELETE FROM public.settings WHERE key = p_key;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  DELETE FROM public.automation_event_outbox WHERE source = 'updater_support';
  PERFORM public.log_audit_write('updater_delete', 'setting', p_key,
    '{}'::jsonb, jsonb_build_object('rows_deleted', v_deleted), btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'deleted', true, 'rows_deleted', v_deleted);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['updater_outbox_record(text,text,text,integer,text)',
                           'updater_settings_delete(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.updater_outbox_record(text,text,text,integer,text),
      public.updater_settings_delete(text,text) TO pmis_app;
  END IF;
END $$;

ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
