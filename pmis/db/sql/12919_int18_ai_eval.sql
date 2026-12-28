-- 12919 INT-18: scheduled AI evaluation due state (weekly or on model/prompt/provider change).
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
