-- 202612312322_feat28_prediction (FEAT-28): prediction for failures,
-- energy and On-Air dates. Explainable statistical models inside the
-- database: failure probability per asset class (feeds FEAT-16 health),
-- abnormal fuel or battery (FEAT-11 energy), On-Air delay risk per site
-- from task history, scored over the FEAT-27 time-series pattern.
-- ml_models(code, version, features, metrics, status) and
-- ml_scores(model, subject, date, score, reasons). A model cannot be
-- enabled without a back-test better than the simple baseline; every
-- score shows its top reasons; proposals only, never automatic action.
-- Settings ai.prediction OFF by default. Depends FEAT-11, FEAT-16,
-- FEAT-27 (all pushed). FEAT-02/09/10/18 untouched.
-- Mirror: apps/api/prisma/migrations/202612312322_feat28_prediction/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.ml_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL, version int NOT NULL DEFAULT 1,
  kind text NOT NULL CHECK (kind IN ('failure','energy','onair')),
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  baseline_metric numeric, backtest_metric numeric,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','backtested','enabled','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (code, version),
  CHECK (status <> 'enabled' OR (backtest_metric IS NOT NULL
    AND baseline_metric IS NOT NULL AND backtest_metric < baseline_metric)));
CREATE TABLE IF NOT EXISTS public.ml_backtest_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_code text NOT NULL, subject_ref text NOT NULL DEFAULT '',
  predicted numeric NOT NULL, baseline_predicted numeric NOT NULL,
  actual numeric NOT NULL, observed_at date NOT NULL DEFAULT current_date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (model_code, subject_ref, observed_at));
CREATE TABLE IF NOT EXISTS public.ml_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_code text NOT NULL, model_version int NOT NULL DEFAULT 1,
  kind text NOT NULL CHECK (kind IN ('failure','energy','onair')),
  subject_kind text NOT NULL DEFAULT 'asset', subject_ref text NOT NULL,
  score_date date NOT NULL DEFAULT current_date,
  score numeric NOT NULL CHECK (score >= 0 AND score <= 1),
  band text NOT NULL CHECK (band IN ('low','medium','high','critical')),
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposal text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'proposed'
    CHECK (state IN ('proposed','accepted','dismissed')),
  decided_by text, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (model_code, subject_ref, score_date));

CREATE OR REPLACE FUNCTION public.ml_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('ai.prediction');
BEGIN
  RETURN '{"enabled":false,"proposals_only":true,"auto_action":false,"min_backtest_cases":20,"roles":["OM_MANAGER","PMO_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb) || '{"proposals_only":true,"auto_action":false}'::jsonb;
END $$;

CREATE OR REPLACE FUNCTION public.ml_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.ml_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ml_model_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: model registry door, audited; enable needs back-test.
DECLARE v_id uuid; v_status text := coalesce(p ->> 'status','draft');
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ml_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_status = 'enabled' AND NOT EXISTS (
    SELECT 1 FROM public.ml_models m
    WHERE m.code = p ->> 'code'
      AND m.version = coalesce((p ->> 'version')::int, 1)
      AND m.backtest_metric IS NOT NULL AND m.baseline_metric IS NOT NULL
      AND m.backtest_metric < m.baseline_metric) THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.ml_models
    (code, version, kind, features, metrics, baseline_metric, backtest_metric, status)
  VALUES (coalesce(p ->> 'code', 'ML-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce((p ->> 'version')::int, 1), coalesce(p ->> 'kind','failure'),
    coalesce(p -> 'features','[]'::jsonb), coalesce(p -> 'metrics','{}'::jsonb),
    nullif(p ->> 'baseline_metric','')::numeric,
    nullif(p ->> 'backtest_metric','')::numeric, v_status)
  ON CONFLICT (code, version) DO UPDATE SET kind = EXCLUDED.kind,
    features = EXCLUDED.features, metrics = EXCLUDED.metrics,
    baseline_metric = coalesce(EXCLUDED.baseline_metric, public.ml_models.baseline_metric),
    backtest_metric = coalesce(EXCLUDED.backtest_metric, public.ml_models.backtest_metric),
    status = EXCLUDED.status, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.ml_models x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.ml_backtest_case_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: back-test evidence door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ml_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.ml_backtest_cases
    (model_code, subject_ref, predicted, baseline_predicted, actual, observed_at)
  VALUES (p ->> 'model_code', coalesce(p ->> 'subject_ref',''),
    (p ->> 'predicted')::numeric, (p ->> 'baseline_predicted')::numeric,
    (p ->> 'actual')::numeric,
    coalesce(nullif(p ->> 'observed_at','')::date, current_date))
  ON CONFLICT (model_code, subject_ref, observed_at) DO UPDATE SET
    predicted = EXCLUDED.predicted,
    baseline_predicted = EXCLUDED.baseline_predicted, actual = EXCLUDED.actual
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.ml_backtest_cases x WHERE x.id = v_id);
END $$;

-- Back-test: mean absolute error of the model against the simple
-- baseline on the same cases; better than baseline is the only door
-- to status backtested, and from there to enabled.
CREATE OR REPLACE FUNCTION public.ml_backtest_run(p_model_code text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: back-test door, audited.
DECLARE
  v_cases bigint; v_mae numeric; v_base numeric; v_min int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ml_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  v_min := coalesce((public.ml_cfg() ->> 'min_backtest_cases')::int, 20);
  SELECT count(*), avg(abs(predicted - actual)),
         avg(abs(baseline_predicted - actual))
    INTO v_cases, v_mae, v_base
  FROM public.ml_backtest_cases WHERE model_code = p_model_code;
  IF v_cases < v_min THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.ml_models SET backtest_metric = v_mae, baseline_metric = v_base,
    metrics = metrics || jsonb_build_object('backtest_cases', v_cases,
      'mae', v_mae, 'baseline_mae', v_base, 'backtested_at', now()),
    status = CASE WHEN v_mae < v_base AND status = 'draft'
                  THEN 'backtested' ELSE status END,
    updated_at = now()
  WHERE code = p_model_code;
  RETURN jsonb_build_object('model_code', p_model_code, 'cases', v_cases,
    'mae', v_mae, 'baseline_mae', v_base, 'better_than_baseline', v_mae < v_base);
END $$;

-- Explainable score: logistic over weighted features; reasons are the
-- top feature contributions, each with its label and value.
CREATE OR REPLACE FUNCTION public.ml_score_run(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: scoring door, audited; proposal only, no action taken.
DECLARE
  v_model public.ml_models%ROWTYPE;
  v_inputs jsonb := coalesce(p -> 'inputs', '{}'::jsonb);
  v_z numeric := coalesce((p ->> 'intercept')::numeric, -2);
  v_score numeric; v_band text; v_reasons jsonb; v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ml_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_model FROM public.ml_models
   WHERE code = p ->> 'model_code' AND status = 'enabled'
   ORDER BY version DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT v_z + coalesce(sum((f ->> 'weight')::numeric
           * coalesce((v_inputs ->> (f ->> 'key'))::numeric, 0)), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'key', f ->> 'key', 'label_en', coalesce(f ->> 'label_en', f ->> 'key'),
           'label_ar', coalesce(f ->> 'label_ar', f ->> 'key'),
           'value', coalesce((v_inputs ->> (f ->> 'key'))::numeric, 0),
           'contribution', round((f ->> 'weight')::numeric
             * coalesce((v_inputs ->> (f ->> 'key'))::numeric, 0), 4))
           ORDER BY abs((f ->> 'weight')::numeric
             * coalesce((v_inputs ->> (f ->> 'key'))::numeric, 0)) DESC), '[]'::jsonb)
    INTO v_z, v_reasons
  FROM jsonb_array_elements(v_model.features) f;
  v_score := round((1 / (1 + exp(-v_z)))::numeric, 4);
  v_band := CASE WHEN v_score >= 0.85 THEN 'critical'
                 WHEN v_score >= 0.65 THEN 'high'
                 WHEN v_score >= 0.4 THEN 'medium' ELSE 'low' END;
  INSERT INTO public.ml_scores
    (model_code, model_version, kind, subject_kind, subject_ref, score_date,
     score, band, reasons, proposal)
  VALUES (v_model.code, v_model.version, v_model.kind,
    coalesce(p ->> 'subject_kind','asset'), p ->> 'subject_ref',
    coalesce(nullif(p ->> 'score_date','')::date, current_date),
    v_score, v_band,
    (SELECT coalesce(jsonb_agg(x), '[]'::jsonb)
       FROM (SELECT x FROM jsonb_array_elements(v_reasons) x LIMIT 3) s),
    coalesce(p ->> 'proposal',''))
  ON CONFLICT (model_code, subject_ref, score_date) DO UPDATE SET
    score = EXCLUDED.score, band = EXCLUDED.band, reasons = EXCLUDED.reasons,
    proposal = EXCLUDED.proposal, state = 'proposed', updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.ml_scores x WHERE x.id = v_id);
END $$;

-- Human decision only: accepting records the proposal decision and
-- takes no automatic action anywhere.
CREATE OR REPLACE FUNCTION public.ml_score_decide(p_id uuid, p_decision text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: human decision door, audited.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ml_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_decision NOT IN ('accepted','dismissed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.ml_scores SET state = p_decision, decided_at = now(),
    updated_at = now() WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN (SELECT to_jsonb(x) FROM public.ml_scores x WHERE x.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.ml_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; scores carry their top reasons.
BEGIN
  PERFORM public.ml_gate(false);
  RETURN jsonb_build_object(
    'cfg', public.ml_cfg(),
    'models', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.code, m.version)
      FROM public.ml_models m), '[]'::jsonb),
    'scores', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.score DESC)
      FROM (SELECT * FROM public.ml_scores ORDER BY score DESC LIMIT 100) s),
      '[]'::jsonb),
    'kpi', jsonb_build_object(
      'models', (SELECT count(*) FROM public.ml_models),
      'enabled', (SELECT count(*) FROM public.ml_models WHERE status = 'enabled'),
      'proposed', (SELECT count(*) FROM public.ml_scores WHERE state = 'proposed'),
      'high_or_critical', (SELECT count(*) FROM public.ml_scores
        WHERE band IN ('high','critical') AND state = 'proposed')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ml_models','ml_backtest_cases','ml_scores'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.prediction','ai','object',
   '{"enabled":false,"proposals_only":true,"auto_action":false,"min_backtest_cases":20,"roles":["OM_MANAGER","PMO_MANAGER"]}'::jsonb,
   NULL,'/settings/ai/prediction',
   'Prediction for failures, energy and On-Air dates; proposals only, never automatic action.',
   '202612312322 FEAT-28',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"ai/prediction","label_en":"Prediction","label_ar":"التنبؤ","order":55}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/assets","en":"Assets","ar":"الأصول"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ml_cfg()','ml_gate(boolean)','ml_model_save(jsonb,text)','ml_backtest_case_save(jsonb,text)','ml_backtest_run(text,text)','ml_score_run(jsonb,text)','ml_score_decide(uuid,text,text)','ml_dashboard_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
