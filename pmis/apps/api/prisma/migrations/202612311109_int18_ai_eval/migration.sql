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
DECLARE v_due boolean;
BEGIN
  SELECT last_run_at IS NULL OR due_reason IS NOT NULL OR last_run_at < now() - interval '7 days'
    INTO v_due FROM public.ai_eval_schedule WHERE id=1;
  IF v_due THEN UPDATE public.ai_eval_schedule SET last_run_at=now(), due_reason=NULL, updated_at=now() WHERE id=1; END IF;
  RETURN jsonb_build_object('due', coalesce(v_due,false));
END $$;
CREATE OR REPLACE FUNCTION public.ai_eval_mark_due(p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.ai_eval_schedule SET due_reason=left(p_reason,200), updated_at=now() WHERE id=1
  RETURNING jsonb_build_object('due', true, 'reason', due_reason)
$$;

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['itsm_sync_state','audit_anchor_settings','calendar_links','om_connector_sources','om_agent_state','om_bridge_subscriptions','ai_eval_schedule'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flows''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flows anchor was not found'; END IF;
      def := replace(def, '''automation_flows''', '''automation_flows'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['connector_acceptance_runs','itsm_webhook_nonces'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
      def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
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
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
