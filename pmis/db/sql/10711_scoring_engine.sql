-- 10711_scoring_engine (engine package H, scoring, 2026-12-12): one scoring/ranking engine.
-- Mirror: db/sql/10711_scoring_engine.sql (kept byte-identical).
--
-- WHAT. The company-score model generalised: a profile declares factors (measure key read from
-- the metrics engine by the consumer, good/bad mapping in either direction, weight, minimum
-- sample); evaluation maps each factor to 0..100, leaves out factors without data or below the
-- minimum sample, re-weights the rest, and bands the total through the one banding/RAG table of
-- the profile. Contractor ranking, dashboard RAG, data-quality score, health and PMO portfolio
-- scoring are profiles of this engine, not separate threshold code; alert rules read the band.
-- Every evaluation is stored in score_history with its factor lines, so a score is explainable
-- and its trend readable. Settings group scoring_engine. Spec:
-- docs/specs/engine-package-h-search-scoring-validation-labels-attachments.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.score_profiles (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 160),
  label_ar text NOT NULL CHECK (char_length(btrim(label_ar)) BETWEEN 1 AND 160),
  module text NOT NULL CHECK (module ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  bands jsonb NOT NULL DEFAULT '[{"min":85,"band":"excellent","rag":"green"},{"min":70,"band":"good","rag":"green"},{"min":50,"band":"fair","rag":"amber"},{"min":0,"band":"poor","rag":"red"}]'::jsonb
    CHECK (jsonb_typeof(bands) = 'array' AND jsonb_array_length(bands) BETWEEN 1 AND 20),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.score_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.score_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.score_profiles FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.score_profiles FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE TABLE public.score_factors (
  profile_key text NOT NULL REFERENCES public.score_profiles (key),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 160),
  label_ar text NOT NULL CHECK (char_length(btrim(label_ar)) BETWEEN 1 AND 160),
  measure_key text NOT NULL CHECK (measure_key ~ '^[a-z][a-z0-9_.-]{1,119}$'),
  weight numeric NOT NULL CHECK (weight > 0 AND weight <= 1000),
  good numeric NOT NULL,
  bad numeric NOT NULL,
  min_sample int NOT NULL DEFAULT 0 CHECK (min_sample >= 0),
  enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (profile_key, code),
  CHECK (good <> bad)
);
ALTER TABLE public.score_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.score_factors FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.score_factors FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.score_factors FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE TABLE public.score_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_key text NOT NULL REFERENCES public.score_profiles (key),
  subject_type text NOT NULL CHECK (subject_type ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  subject_id text NOT NULL CHECK (char_length(subject_id) BETWEEN 1 AND 200),
  region_id int,
  total numeric CHECK (total IS NULL OR (total >= 0 AND total <= 100)),
  band text,
  rag text CHECK (rag IS NULL OR rag IN ('green', 'amber', 'red', 'grey')),
  coverage_pct numeric NOT NULL DEFAULT 0 CHECK (coverage_pct >= 0 AND coverage_pct <= 100),
  factors jsonb NOT NULL DEFAULT '[]'::jsonb,
  evaluated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.score_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.score_history FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.score_history FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.score_history FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE INDEX score_history_subject_idx ON public.score_history (profile_key, subject_type, subject_id, created_at DESC);

INSERT INTO public.score_profiles (key, label_en, label_ar, module) VALUES
  ('company', 'Company score', 'درجة الشركة', 'contractors'),
  ('data_quality', 'Data quality score', 'درجة جودة البيانات', 'dashboard'),
  ('health', 'Health score', 'درجة الصحة', 'dashboard'),
  ('portfolio', 'Portfolio score', 'درجة المحفظة', 'dashboard')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.score_factors (profile_key, code, label_en, label_ar, measure_key, weight, good, bad, min_sample) VALUES
  ('company', 'schedule', 'Schedule', 'الجدول', 'tasks_late_pct', 25, 0, 50, 1),
  ('company', 'quality', 'Quality', 'الجودة', 'quality_fail_pct', 25, 0, 50, 1),
  ('company', 'snags', 'Snags', 'الملاحظات', 'snags_overdue_pct', 25, 0, 100, 1),
  ('company', 'responsiveness', 'Responsiveness', 'الاستجابة', 'sites_started_in_time_pct', 25, 100, 0, 1),
  ('data_quality', 'completeness', 'Completeness', 'الاكتمال', 'dq_completeness_pct', 50, 100, 0, 1),
  ('data_quality', 'freshness', 'Freshness', 'الحداثة', 'dq_freshness_pct', 50, 100, 0, 1),
  ('health', 'progress', 'Progress', 'التقدم', 'progress_pct', 50, 100, 0, 1),
  ('health', 'delay', 'Delay', 'التأخير', 'delay_days', 50, 0, 90, 1)
ON CONFLICT (profile_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.scoring_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'scoring_engine.enabled'), true),
    'min_coverage_pct', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'scoring_engine.min_coverage_pct'), 0),
    'history_retention_days', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'scoring_engine.history_retention_days'), 0))
$$;

-- The one banding/RAG rule: the highest band whose minimum the total reaches.
CREATE OR REPLACE FUNCTION public.score_band(p_profile_key text, p_total numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE b jsonb;
BEGIN
  IF p_total IS NULL THEN RETURN jsonb_build_object('band', NULL, 'rag', 'grey'); END IF;
  SELECT x INTO b FROM public.score_profiles p, jsonb_array_elements(p.bands) x
   WHERE p.key = p_profile_key AND (x ->> 'min')::numeric <= p_total
   ORDER BY (x ->> 'min')::numeric DESC LIMIT 1;
  RETURN jsonb_build_object('band', b ->> 'band', 'rag', coalesce(b ->> 'rag', 'grey'));
END $$;

CREATE OR REPLACE FUNCTION public.score_profiles_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('settings', public.scoring_engine_cfg(),
    'can_write', public.app_user_is_system_admin(public.app_actor()),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key', p.key, 'label_en', p.label_en, 'label_ar', p.label_ar,
        'module', p.module, 'bands', p.bands, 'enabled', p.enabled,
        'factors', coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.code) FROM public.score_factors f WHERE f.profile_key = p.key), '[]'::jsonb))
        ORDER BY p.key) FROM public.score_profiles p), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.score_profile_save(p_profile jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_admin(p_reason); k text := lower(btrim(coalesce(p_profile ->> 'key', ''))); f jsonb;
BEGIN
  IF k !~ '^[a-z][a-z0-9_.-]{1,79}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/key', 'code', 'invalid', 'message', 'A profile key of letters, digits, dots, dashes or underscores.'))));
  END IF;
  INSERT INTO public.score_profiles (key, label_en, label_ar, module, bands, enabled, created_by)
  VALUES (k, btrim(p_profile ->> 'label_en'), btrim(p_profile ->> 'label_ar'), lower(btrim(p_profile ->> 'module')),
          coalesce(p_profile -> 'bands', '[{"min":85,"band":"excellent","rag":"green"},{"min":70,"band":"good","rag":"green"},{"min":50,"band":"fair","rag":"amber"},{"min":0,"band":"poor","rag":"red"}]'::jsonb),
          coalesce((p_profile ->> 'enabled')::boolean, true), actor)
  ON CONFLICT (key) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, module = EXCLUDED.module,
    bands = EXCLUDED.bands, enabled = EXCLUDED.enabled, updated_at = now();
  IF p_profile ? 'factors' THEN
    DELETE FROM public.score_factors WHERE profile_key = k;
    FOR f IN SELECT value FROM jsonb_array_elements(p_profile -> 'factors') LOOP
      INSERT INTO public.score_factors (profile_key, code, label_en, label_ar, measure_key, weight, good, bad, min_sample, enabled)
      VALUES (k, lower(btrim(f ->> 'code')), btrim(f ->> 'label_en'), btrim(f ->> 'label_ar'), lower(btrim(f ->> 'measure_key')),
              (f ->> 'weight')::numeric, (f ->> 'good')::numeric, (f ->> 'bad')::numeric,
              coalesce((f ->> 'min_sample')::int, 0), coalesce((f ->> 'enabled')::boolean, true));
    END LOOP;
  END IF;
  PERFORM public.log_audit_write('score_profile_save', 'score_profile', k, NULL,
    jsonb_build_object('module', p_profile ->> 'module'), btrim(p_reason), NULL, NULL);
  RETURN (SELECT jsonb_build_object('key', p.key, 'label_en', p.label_en, 'label_ar', p.label_ar, 'module', p.module,
            'bands', p.bands, 'enabled', p.enabled) FROM public.score_profiles p WHERE p.key = k);
END $$;

-- Evaluate one subject: inputs are measure values the consumer read from the metrics engine
-- ([{code, value, sample}]); this door owns mapping, weighting, banding and history.
CREATE OR REPLACE FUNCTION public.score_evaluate(p_profile_key text, p_subject_type text, p_subject_id text,
  p_region_id int, p_inputs jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.engine_require_actor(); cfg jsonb := public.scoring_engine_cfg();
  prof public.score_profiles%ROWTYPE; regs int[]; lines jsonb := '[]'::jsonb; f record; inp jsonb;
  v numeric; mapped numeric; used numeric := 0; total_weight numeric := 0; weighted numeric := 0;
  total numeric; band jsonb; coverage numeric; row public.score_history%ROWTYPE;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The scoring engine is switched off in Settings.'));
  END IF;
  SELECT * INTO prof FROM public.score_profiles WHERE key = p_profile_key AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No enabled score profile with that key.')); END IF;
  regs := public.wf_actor_regions(prof.module, 'view');
  IF regs IS NOT NULL AND (cardinality(regs) = 0 OR (p_region_id IS NOT NULL AND NOT (p_region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  FOR f IN SELECT * FROM public.score_factors WHERE profile_key = prof.key AND enabled ORDER BY code LOOP
    total_weight := total_weight + f.weight;
    SELECT value INTO inp FROM jsonb_array_elements(coalesce(p_inputs, '[]'::jsonb)) WHERE value ->> 'code' = f.code LIMIT 1;
    v := CASE WHEN inp IS NULL OR inp ->> 'value' IS NULL THEN NULL ELSE (inp ->> 'value')::numeric END;
    IF v IS NULL OR coalesce((inp ->> 'sample')::int, 0) < f.min_sample THEN
      lines := lines || jsonb_build_object('code', f.code, 'measure_key', f.measure_key, 'weight', f.weight,
        'value', v, 'mapped', NULL, 'used_weight', 0, 'source', 'none');
    ELSE
      mapped := round(least(100, greatest(0, (v - f.bad) * 100 / (f.good - f.bad))), 2);
      used := used + f.weight; weighted := weighted + mapped * f.weight;
      lines := lines || jsonb_build_object('code', f.code, 'measure_key', f.measure_key, 'weight', f.weight,
        'value', v, 'mapped', mapped, 'used_weight', f.weight, 'source', 'computed');
    END IF;
    inp := NULL;
  END LOOP;
  coverage := CASE WHEN total_weight > 0 THEN round(used * 100 / total_weight, 2) ELSE 0 END;
  total := CASE WHEN used > 0 AND coverage >= (cfg ->> 'min_coverage_pct')::numeric
                THEN round(weighted / used, 2) ELSE NULL END;
  band := public.score_band(prof.key, total);
  INSERT INTO public.score_history (profile_key, subject_type, subject_id, region_id, total, band, rag, coverage_pct, factors, evaluated_by)
  VALUES (prof.key, lower(btrim(p_subject_type)), p_subject_id, p_region_id, total, band ->> 'band', band ->> 'rag', coverage, lines, actor)
  RETURNING * INTO row;
  PERFORM public.log_audit_write('score_evaluate', 'score_history', row.id::text, NULL,
    jsonb_build_object('profile_key', prof.key, 'subject_type', row.subject_type, 'subject_id', row.subject_id,
      'total', total, 'band', row.band, 'rag', row.rag), NULL, NULL, NULL);
  RETURN jsonb_build_object('id', row.id, 'profile_key', prof.key, 'subject_type', row.subject_type,
    'subject_id', row.subject_id, 'region_id', row.region_id, 'total', total, 'band', row.band, 'rag', row.rag,
    'coverage_pct', coverage, 'factors', lines, 'created_at', row.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.score_history_json(p_profile_key text, p_subject_type text, p_subject_id text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.engine_require_actor();
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'profile_key', h.profile_key,
      'subject_type', h.subject_type, 'subject_id', h.subject_id, 'region_id', h.region_id, 'total', h.total,
      'band', h.band, 'rag', h.rag, 'coverage_pct', h.coverage_pct, 'factors', h.factors, 'created_at', h.created_at)
      ORDER BY h.created_at DESC)
    FROM (SELECT * FROM public.score_history
           WHERE (p_profile_key IS NULL OR profile_key = p_profile_key)
             AND (p_subject_type IS NULL OR subject_type = p_subject_type)
             AND (p_subject_id IS NULL OR subject_id = p_subject_id)
           ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)) h), '[]'::jsonb));
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "scoring_engine.enabled"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "scoring_engine", "key": "scoring_engine.enabled", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "scoring_engine.min_coverage_pct"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "scoring_engine", "key": "scoring_engine.min_coverage_pct", "kind": "int", "min": 0, "max": 100, "default": 0}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "scoring_engine.history_retention_days"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "scoring_engine", "key": "scoring_engine.history_retention_days", "kind": "int", "min": 0, "max": 3650, "default": 0}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.score_profiles TO pmis_definer;
GRANT SELECT, UPDATE ON public.score_profiles TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.score_factors TO pmis_definer;
GRANT SELECT, UPDATE ON public.score_factors TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.score_history TO pmis_definer;
GRANT SELECT, UPDATE ON public.score_history TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['scoring_engine_cfg()', 'score_band(text,numeric)', 'score_profiles_json()', 'score_profile_save(jsonb,text)', 'score_evaluate(text,text,text,int,jsonb)', 'score_history_json(text,text,text,int)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.scoring_engine_cfg(), public.score_band(text,numeric), public.score_profiles_json(), public.score_profile_save(jsonb,text), public.score_evaluate(text,text,text,int,jsonb), public.score_history_json(text,text,text,int) TO pmis_app;
    GRANT SELECT ON public.score_profiles TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.score_profiles FROM pmis_app;
    GRANT SELECT ON public.score_factors TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.score_factors FROM pmis_app;
    GRANT SELECT ON public.score_history TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.score_history FROM pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''settings'', ''nav_item_catalogue'', ''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''score_profiles''' IN def) = 0 AND position('''score_factors''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ' ''score_profiles'', ''score_factors'',');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''score_history''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''score_history'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('score_history' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''score_history'', ' || marker);
    END IF;
  END LOOP;
END $$;
