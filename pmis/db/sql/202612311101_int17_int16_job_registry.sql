-- 999632 INT-17/INT-16: seed scheduler codes; one guided switch activates the matching loop.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='job_registry' AND c.relkind IN ('r','p')) THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
      ('teams_dispatch','Teams dispatch','إرسال Teams','minutes'),
      ('slack_dispatch','Slack dispatch','إرسال Slack','minutes'),
      ('mobile_push','Mobile push','إشعارات الجوال','minutes'),
      ('inbound_pull','Inbound pull','السحب الوارد','minutes'),
      ('om_connector','O&M connector ingest','استقبال موصلات التشغيل والصيانة','minutes'),
      ('connector_retry','Connector retry','إعادة محاولة الموصلات','minutes'),
      ('itsm_sync','ServiceNow/Zendesk sync','مزامنة ServiceNow/Zendesk','minutes'),
      ('mailbox_sync','Mailbox automatic sync','المزامنة التلقائية للبريد','minutes'),
      ('ai_eval_scheduled','AI evaluation schedule','جدولة تقييم الذكاء الاصطناعي','weekly')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.connector_loop_code(p_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_key WHEN 'jira' THEN 'jira_sync' WHEN 'erp' THEN 'ext_sync'
    WHEN 'servicenow' THEN 'itsm_sync' WHEN 'zendesk' THEN 'itsm_sync'
    WHEN 'teams' THEN 'teams_dispatch' WHEN 'slack' THEN 'slack_dispatch'
    ELSE NULL END
$$;
CREATE OR REPLACE FUNCTION public.connector_loop_activate(p_key text, p_active boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings connection save/activation door in the API (admin.settings + reason checked there); EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the job_registry switch for the named connector loop.
DECLARE v_code text := public.connector_loop_code(p_key); v_test jsonb; v_set jsonb;
BEGIN
  IF v_code IS NULL THEN RETURN jsonb_build_object('key', p_key, 'loop', NULL, 'active', p_active); END IF;
  IF p_active AND v_code IN ('ext_sync','jira_sync') THEN
    v_test := public.admin_test_loop_activation(v_code, p_reason);
    v_set := public.admin_set_loop_activation(v_code, true, p_reason, NULL);
    RETURN jsonb_build_object('key', p_key, 'loop', v_code, 'active', true, 'test', v_test, 'set', v_set);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='job_registry' AND c.relkind IN ('r','p')) THEN
    UPDATE public.job_registry SET is_active = p_active WHERE code = v_code;
  END IF;
  RETURN jsonb_build_object('key', p_key, 'loop', v_code, 'active', p_active);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connector_loop_activate(text,boolean,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
