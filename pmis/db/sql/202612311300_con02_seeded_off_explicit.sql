-- CON-02: seeded-OFF scheduler loops must be OFF explicitly, never by default.
-- 202612311101 seeded nine codes without is_active; job_registry.is_active
-- defaults to true (1097), so the six loops job-gate.ts lists in
-- SEEDED_OFF_CODES (inbound_pull, om_connector, connector_retry, itsm_sync,
-- mailbox_sync, ai_eval_scheduled) were seeded ON. This corrective migration
-- (1101 is applied history and is not edited) states every code's seed state
-- explicitly and turns the six off only where no admin ever touched the row:
-- admin_save_job_registry stamps rev+1/updated_by, so rev=0 AND
-- updated_by IS NULL means "still exactly as seeded". itsm_sync is also
-- skipped when itsm_sync_state has rows (a real sync already ran, which only
-- happens after an admin activated the ServiceNow/Zendesk connection).
-- teams_dispatch/slack_dispatch/mobile_push are not in SEEDED_OFF_CODES:
-- their intended seed state is ON, stated explicitly here.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='job_registry' AND c.relkind IN ('r','p')) THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('teams_dispatch','Teams dispatch','إرسال Teams','minutes',true),
      ('slack_dispatch','Slack dispatch','إرسال Slack','minutes',true),
      ('mobile_push','Mobile push','إشعارات الجوال','minutes',true),
      ('inbound_pull','Inbound pull','السحب الوارد','minutes',false),
      ('om_connector','O&M connector ingest','استقبال موصلات التشغيل والصيانة','minutes',false),
      ('connector_retry','Connector retry','إعادة محاولة الموصلات','minutes',false),
      ('itsm_sync','ServiceNow/Zendesk sync','مزامنة ServiceNow/Zendesk','minutes',false),
      ('mailbox_sync','Mailbox automatic sync','المزامنة التلقائية للبريد','minutes',false),
      ('ai_eval_scheduled','AI evaluation schedule','جدولة تقييم الذكاء الاصطناعي','weekly',false)
    ON CONFLICT (code) DO NOTHING;
    UPDATE public.job_registry SET is_active = false
     WHERE code IN ('inbound_pull','om_connector','connector_retry','mailbox_sync','ai_eval_scheduled')
       AND rev = 0 AND updated_by IS NULL AND is_active;
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relname='itsm_sync_state' AND c.relkind IN ('r','p'))
       OR NOT EXISTS (SELECT 1 FROM public.itsm_sync_state) THEN
      UPDATE public.job_registry SET is_active = false
       WHERE code = 'itsm_sync' AND rev = 0 AND updated_by IS NULL AND is_active;
    END IF;
  END IF;
END $$;
-- connector_loop_activate (1101) flipped is_active without stamping the row,
-- so a later corrective pass could not tell an admin activation from the
-- seed. Stamp rev/updated_at/updated_by exactly like admin_save_job_registry.
CREATE OR REPLACE FUNCTION public.connector_loop_activate(p_key text, p_active boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings connection save/activation door; the admin.settings
  -- right and the reason are checked again inside this definer door (never only
  -- in the API), EXECUTE is revoked from PUBLIC below and granted to
  -- sham_app/sham_definer only, and the write is only the job_registry switch
  -- for the named connector loop, audited below.
DECLARE v_code text := public.connector_loop_code(p_key); v_test jsonb; v_set jsonb;
        v_before jsonb; v_after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_code IS NULL THEN RETURN jsonb_build_object('key', p_key, 'loop', NULL, 'active', p_active); END IF;
  IF p_active AND v_code IN ('ext_sync','jira_sync') THEN
    v_test := public.admin_test_loop_activation(v_code, p_reason);
    v_set := public.admin_set_loop_activation(v_code, true, p_reason, NULL);
    RETURN jsonb_build_object('key', p_key, 'loop', v_code, 'active', true, 'test', v_test, 'set', v_set);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='job_registry' AND c.relkind IN ('r','p')) THEN
    SELECT to_jsonb(j) INTO v_before FROM public.job_registry j WHERE j.code = v_code;
    UPDATE public.job_registry
       SET is_active = p_active, rev = rev + 1, updated_at = now(), updated_by = public.app_actor()
     WHERE code = v_code;
    IF FOUND THEN
      SELECT to_jsonb(j) INTO v_after FROM public.job_registry j WHERE j.code = v_code;
      PERFORM public.log_audit_write('connector_loop_activate', 'setting', v_code,
                                     v_before, v_after, btrim(p_reason));
    END IF;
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
