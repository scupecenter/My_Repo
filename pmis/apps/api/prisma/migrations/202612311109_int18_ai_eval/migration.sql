-- 999640 INT-18: scheduled AI evaluation due state (weekly or on model/prompt/provider change).
CREATE TABLE IF NOT EXISTS public.ai_eval_schedule (
  id integer PRIMARY KEY CHECK (id=1), last_run_at timestamptz,
  due_reason text, fingerprint text, updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.ai_eval_schedule (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.ai_eval_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_eval_schedule FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='ai_eval_schedule' AND policyname='ai_eval_schedule_definer') THEN
    CREATE POLICY ai_eval_schedule_definer ON public.ai_eval_schedule TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.ai_eval_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: ai_eval_scheduled job door called by the signed scheduled-evaluation tick in the API; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the single due-state row.
DECLARE v_due boolean;
BEGIN
  SELECT last_run_at IS NULL OR due_reason IS NOT NULL OR last_run_at < now() - interval '7 days'
    INTO v_due FROM public.ai_eval_schedule WHERE id=1;
  IF v_due THEN UPDATE public.ai_eval_schedule SET last_run_at=now(), due_reason=NULL, updated_at=now() WHERE id=1; END IF;
  RETURN jsonb_build_object('due', coalesce(v_due,false));
END $$;
CREATE OR REPLACE FUNCTION public.ai_eval_mark_due(p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal due-marking door for the AI evaluation schedule; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the single due-state row.
  UPDATE public.ai_eval_schedule SET due_reason=left(p_reason,200), updated_at=now() WHERE id=1
  RETURNING jsonb_build_object('due', true, 'reason', due_reason)
$$;

-- data_reset classification (ARC-03 catalogue rows; data_reset_plan reads
-- cat_reset_table since 202612282201): every table this carrier creates is
-- classified here and in docs/ops/data-reset.md. Keep/log only, so no
-- data_reset_core delete-order entry is needed.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('itsm_sync_state', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('audit_anchor_settings', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('calendar_links', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('om_connector_sources', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('om_agent_state', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('om_bridge_subscriptions', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('ai_eval_schedule', 'keep', NULL, NULL, 0, NULL,
      'Carrier #4544 table: configuration/state, kept by a reset');
    PERFORM public.cat_reset_table_upsert('connector_acceptance_runs', 'log', NULL, NULL, 0, NULL,
      'Carrier #4544 table: append-only operational log, kept by a reset');
    PERFORM public.cat_reset_table_upsert('itsm_webhook_nonces', 'log', NULL, NULL, 0, NULL,
      'Carrier #4544 table: append-only operational log, kept by a reset');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.connector_acceptance_runs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.itsm_sync_state TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.itsm_webhook_nonces TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.audit_anchor_settings TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.calendar_links TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.om_connector_sources TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.om_agent_state TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.om_bridge_subscriptions TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.ai_eval_schedule TO sham_reset_owner'; END IF; END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_eval_due()','ai_eval_mark_due(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
