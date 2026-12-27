-- 999505_bi_audit_completion (#3849 audit): BI package completion.
-- Mirror: db/sql/999505_bi_audit_completion.sql (identical).
-- Full delete (not row blanking), Report Center door, one-outbox delivery log,
-- FORCE RLS on the outbox, registry OFF Arabic/English.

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
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.bi_odata_delete(text), public.bi_report_json() TO pmis_app;
  END IF;
END $$;

ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
