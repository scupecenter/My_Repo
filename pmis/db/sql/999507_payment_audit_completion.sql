-- 999507_payment_audit_completion (#4067 audit): one outbox, OFF default, report, full delete.
-- Mirror: db/sql/999507_payment_audit_completion.sql (identical).

-- Licence/payment never default ON.
DO $$
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE public.settings
       SET value = value || '{"enabled": false}'::jsonb
     WHERE key IN ('license.activation', 'payment.gateway')
       AND coalesce((value ->> 'enabled')::boolean, false)
       AND NOT (value ? 'tested_fingerprint');
  END IF;
END $$;

/** Payment delivery log/DLQ on the one automation_event_outbox. */
CREATE OR REPLACE FUNCTION public.payment_outbox_record(
  p_event text, p_dedupe text, p_status text, p_attempt int, p_error text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_status NOT IN ('pending', 'done', 'dead') THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
     available_at, processed_at)
  VALUES (left(p_dedupe, 240), 'payment_gateway', left(p_event, 120),
    jsonb_build_object('attempt', p_attempt),
    public.automation_event_subject_key('payment_gateway', p_event, '{}'::jsonb),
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

/** Report Center door for payments/licence. */
CREATE OR REPLACE FUNCTION public.payment_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_pending int := 0; v_dead int := 0; v_done int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE status = 'pending'),
           count(*) FILTER (WHERE status = 'dead'),
           count(*) FILTER (WHERE status = 'done')
      INTO v_pending, v_dead, v_done
      FROM public.automation_event_outbox WHERE source = 'payment_gateway';
  END IF;
  RETURN jsonb_build_object('key', 'connector_payment_gateway', 'tab', 8,
    'label_en', 'Payments, licence & Marketplace',
    'label_ar', 'المدفوعات والترخيص والسوق',
    'pending', v_pending, 'dead_letters', v_dead, 'done', v_done,
    'outbox', 'automation_event_outbox');
END
$$;

/** Full delete: payment setting row + its outbox rows removed. */
CREATE OR REPLACE FUNCTION public.payment_settings_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  DELETE FROM public.settings WHERE key = 'payment.gateway';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  DELETE FROM public.automation_event_outbox WHERE source = 'payment_gateway';
  PERFORM public.log_audit_write('payment_delete', 'setting', 'payment.gateway',
    '{}'::jsonb, jsonb_build_object('rows_deleted', v_deleted), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'rows_deleted', v_deleted);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['payment_outbox_record(text,text,text,integer,text)',
                           'payment_report_json()', 'payment_settings_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.payment_outbox_record(text,text,text,integer,text),
      public.payment_report_json(), public.payment_settings_delete(text) TO pmis_app;
  END IF;
END $$;

ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
