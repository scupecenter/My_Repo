-- 11720_pmo_governance_wiring: API/UI wiring doors for the programme71 partials
-- (value economics + business case, readiness gate, gate assurance, decision
-- register, workforce planning, goals alignment, dynamic reprioritization).
-- Gate assurance / decision tables are the 11620 registers; goals, goal_links,
-- pmo_benefit_goal_links and pmo_funding_sources are read, never duplicated.
-- Settings pmo.governance, off by default. Mirror: prisma migration (byte-identical).
-- RESET: record tables DELETE with project data; setting KEEP.

CREATE TABLE IF NOT EXISTS public.pmo_business_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 60),
  title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar text CHECK (title_ar IS NULL OR char_length(title_ar) <= 200),
  project_id uuid, goal_id uuid, funding_source_id uuid,
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  cashflows jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cashflows) = 'array'),
  planned_benefit numeric NOT NULL DEFAULT 0 CHECK (planned_benefit >= 0),
  realized_benefit numeric NOT NULL DEFAULT 0 CHECK (realized_benefit >= 0),
  planned_cost numeric NOT NULL DEFAULT 0 CHECK (planned_cost >= 0),
  actual_cost numeric NOT NULL DEFAULT 0 CHECK (actual_cost >= 0),
  weekly_benefit numeric NOT NULL DEFAULT 0 CHECK (weekly_benefit >= 0),
  delay_weeks numeric NOT NULL DEFAULT 0 CHECK (delay_weeks >= 0),
  completed_on date, pir_completed_on date,
  updated_by uuid REFERENCES public.users (id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.pmo_readiness_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_key text NOT NULL UNIQUE CHECK (char_length(btrim(subject_key)) BETWEEN 1 AND 120),
  project_id uuid, site_id uuid,
  checks jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(checks) = 'object'),
  evidence_links jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_links) = 'array'),
  updated_by uuid REFERENCES public.users (id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.pmo_workforce_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  skill text NOT NULL CHECK (char_length(btrim(skill)) BETWEEN 1 AND 80),
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  demand_fte numeric NOT NULL DEFAULT 0 CHECK (demand_fte >= 0),
  supply_fte numeric NOT NULL DEFAULT 0 CHECK (supply_fte >= 0),
  contractor_fte numeric NOT NULL DEFAULT 0 CHECK (contractor_fte >= 0),
  skill_level numeric CHECK (skill_level IS NULL OR skill_level BETWEEN 0 AND 5),
  required_level numeric CHECK (required_level IS NULL OR required_level BETWEEN 0 AND 5),
  successors integer CHECK (successors IS NULL OR successors >= 0),
  critical_roles integer CHECK (critical_roles IS NULL OR critical_roles >= 0),
  scenario text NOT NULL DEFAULT 'base' CHECK (char_length(btrim(scenario)) BETWEEN 1 AND 60),
  updated_by uuid REFERENCES public.users (id), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario, skill, period)
);
CREATE TABLE IF NOT EXISTS public.pmo_reprioritization_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('funding','risk','strategy')),
  candidates jsonb NOT NULL CHECK (jsonb_typeof(candidates) = 'array'),
  proposal jsonb NOT NULL CHECK (jsonb_typeof(proposal) = 'object'),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected')),
  decided_by uuid REFERENCES public.users (id), decided_at timestamptz, decision_note text,
  created_by uuid REFERENCES public.users (id), created_at timestamptz NOT NULL DEFAULT now()
);
-- Lexical-order guard (isolated-test repairs 2/3): 11624_pmo_business_case_pir
-- and 11621_pmo_workforce_planning sort before 11720 and may already have
-- created these tables with a different shape, in which case the CREATE TABLE
-- IF NOT EXISTS above is a silent no-op and the doors below would reference
-- columns that do not exist (pmo_business_cases_json orders by b.code). Add
-- every column this migration relies on explicitly; on a fresh table created
-- above each ADD COLUMN is a no-op. Columns added to a pre-existing table are
-- nullable here (existing rows have no code yet); the save door always writes
-- them, and the unique index keeps codes unique where present.
ALTER TABLE public.pmo_business_cases
  ADD COLUMN IF NOT EXISTS code text CHECK (code IS NULL OR char_length(btrim(code)) BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS title_en text CHECK (title_en IS NULL OR char_length(btrim(title_en)) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS title_ar text CHECK (title_ar IS NULL OR char_length(title_ar) <= 200),
  ADD COLUMN IF NOT EXISTS project_id uuid,
  ADD COLUMN IF NOT EXISTS goal_id uuid,
  ADD COLUMN IF NOT EXISTS funding_source_id uuid,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS cashflows jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cashflows) = 'array'),
  ADD COLUMN IF NOT EXISTS planned_benefit numeric NOT NULL DEFAULT 0 CHECK (planned_benefit >= 0),
  ADD COLUMN IF NOT EXISTS realized_benefit numeric NOT NULL DEFAULT 0 CHECK (realized_benefit >= 0),
  ADD COLUMN IF NOT EXISTS planned_cost numeric NOT NULL DEFAULT 0 CHECK (planned_cost >= 0),
  ADD COLUMN IF NOT EXISTS actual_cost numeric NOT NULL DEFAULT 0 CHECK (actual_cost >= 0),
  ADD COLUMN IF NOT EXISTS weekly_benefit numeric NOT NULL DEFAULT 0 CHECK (weekly_benefit >= 0),
  ADD COLUMN IF NOT EXISTS delay_weeks numeric NOT NULL DEFAULT 0 CHECK (delay_weeks >= 0),
  ADD COLUMN IF NOT EXISTS completed_on date,
  ADD COLUMN IF NOT EXISTS pir_completed_on date,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.users (id),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS pmo_business_cases_code_key ON public.pmo_business_cases (code);
ALTER TABLE public.pmo_workforce_plan
  ADD COLUMN IF NOT EXISTS skill_level numeric CHECK (skill_level IS NULL OR skill_level BETWEEN 0 AND 5),
  ADD COLUMN IF NOT EXISTS required_level numeric CHECK (required_level IS NULL OR required_level BETWEEN 0 AND 5),
  ADD COLUMN IF NOT EXISTS successors integer CHECK (successors IS NULL OR successors >= 0),
  ADD COLUMN IF NOT EXISTS critical_roles integer CHECK (critical_roles IS NULL OR critical_roles >= 0);

INSERT INTO public.settings (key, value, description, updated_by, updated_at) VALUES
 ('pmo.governance', '{"enabled":false,"discount_rate_pct":10,"cost_of_delay_per_week_pct":1,"readiness_require_all":true,"workforce":{"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40,"succession_cover_min":1},"reprioritization":{"require_human_approval":true,"min_score_delta":5},"business_case":{"leakage_warn_pct":20,"pir_due_days":180}}'::jsonb,
  'PMO governance and value wiring (migration 11720). Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_governance_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"enabled":false,"discount_rate_pct":10,"cost_of_delay_per_week_pct":1,"readiness_require_all":true,"workforce":{"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40,"succession_cover_min":1},"reprioritization":{"require_human_approval":true,"min_score_delta":5},"business_case":{"leakage_warn_pct":20,"pir_due_days":180}}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'pmo.governance';
  RETURN jsonb_build_object('settings', d || coalesce(s.value, '{}'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END, 'updated_by', s.updated_by);
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_pmo_governance_settings(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('pmo.governance','{}'::jsonb,'PMO governance (11720). Off by default.',now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.governance' FOR UPDATE;
  cur := public.pmo_governance_settings_json(); v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR (p_value ->> 'discount_rate_pct')::numeric NOT BETWEEN 0 AND 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'out_of_range', 'Governance settings are out of range.')));
  END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.governance';
  PERFORM public.log_audit_write('pmo_governance_settings_update','setting','pmo.governance', cur -> 'settings', p_value, btrim(p_reason));
  RETURN public.pmo_governance_settings_json();
END $$;

CREATE OR REPLACE FUNCTION public.pmo_business_cases_json() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.code), '[]'::jsonb) FROM public.pmo_business_cases b $$;
CREATE OR REPLACE FUNCTION public.pmo_business_case_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_business_cases;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  INSERT INTO public.pmo_business_cases (code,title_en,title_ar,project_id,goal_id,funding_source_id,currency,cashflows,planned_benefit,realized_benefit,planned_cost,actual_cost,weekly_benefit,delay_weeks,completed_on,pir_completed_on,updated_by)
  VALUES (p->>'code',p->>'title_en',p->>'title_ar',(p->>'project_id')::uuid,(p->>'goal_id')::uuid,(p->>'funding_source_id')::uuid,coalesce(p->>'currency','LYD'),coalesce(p->'cashflows','[]'::jsonb),
    coalesce((p->>'planned_benefit')::numeric,0),coalesce((p->>'realized_benefit')::numeric,0),coalesce((p->>'planned_cost')::numeric,0),coalesce((p->>'actual_cost')::numeric,0),
    coalesce((p->>'weekly_benefit')::numeric,0),coalesce((p->>'delay_weeks')::numeric,0),(p->>'completed_on')::date,(p->>'pir_completed_on')::date,public.app_actor())
  ON CONFLICT (code) DO UPDATE SET title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,project_id=EXCLUDED.project_id,goal_id=EXCLUDED.goal_id,
    funding_source_id=EXCLUDED.funding_source_id,currency=EXCLUDED.currency,cashflows=EXCLUDED.cashflows,planned_benefit=EXCLUDED.planned_benefit,
    realized_benefit=EXCLUDED.realized_benefit,planned_cost=EXCLUDED.planned_cost,actual_cost=EXCLUDED.actual_cost,weekly_benefit=EXCLUDED.weekly_benefit,
    delay_weeks=EXCLUDED.delay_weeks,completed_on=EXCLUDED.completed_on,pir_completed_on=EXCLUDED.pir_completed_on,updated_by=EXCLUDED.updated_by,updated_at=now()
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_business_case_save','pmo_business_case',r.code,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_readiness_json() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.subject_key), '[]'::jsonb) FROM public.pmo_readiness_assessments r $$;
CREATE OR REPLACE FUNCTION public.pmo_readiness_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_readiness_assessments;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  INSERT INTO public.pmo_readiness_assessments (subject_key,project_id,site_id,checks,evidence_links,updated_by)
  VALUES (p->>'subject_key',(p->>'project_id')::uuid,(p->>'site_id')::uuid,coalesce(p->'checks','{}'::jsonb),coalesce(p->'evidence_links','[]'::jsonb),public.app_actor())
  ON CONFLICT (subject_key) DO UPDATE SET project_id=EXCLUDED.project_id,site_id=EXCLUDED.site_id,checks=EXCLUDED.checks,evidence_links=EXCLUDED.evidence_links,updated_by=EXCLUDED.updated_by,updated_at=now()
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_readiness_save','pmo_readiness',r.subject_key,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_assurance_json(p_gate text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.gate_key,a.criterion_key), '[]'::jsonb) FROM public.pmo_gate_assurance a WHERE p_gate IS NULL OR a.gate_key = p_gate $$;
CREATE OR REPLACE FUNCTION public.pmo_gate_assurance_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_gate_assurance;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  INSERT INTO public.pmo_gate_assurance (gate_key,criterion_key,project_id,submitted_by,assured_by,assured_at,outcome,conditions)
  VALUES (p->>'gate_key',p->>'criterion_key',(p->>'project_id')::uuid,(p->>'submitted_by')::uuid,(p->>'assured_by')::uuid,(p->>'assured_at')::date,p->>'outcome',p->>'conditions')
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_gate_assurance_save','pmo_gate_assurance',r.gate_key,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_decision_register_json() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.decided_at), '[]'::jsonb) FROM public.pmo_decision_register d $$;
CREATE OR REPLACE FUNCTION public.pmo_decision_register_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_decision_register;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  INSERT INTO public.pmo_decision_register (kind,subject_key,project_id,decided_by,outcome,rationale,evidence_links,conditions)
  VALUES (p->>'kind',p->>'subject_key',(p->>'project_id')::uuid,public.app_actor(),p->>'outcome',p->>'rationale',coalesce(p->'evidence_links','[]'::jsonb),p->>'conditions')
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_decision_register_save','pmo_decision',r.subject_key,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_workforce_json(p_scenario text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(w) ORDER BY w.scenario,w.skill,w.period), '[]'::jsonb) FROM public.pmo_workforce_plan w WHERE p_scenario IS NULL OR w.scenario = p_scenario $$;
CREATE OR REPLACE FUNCTION public.pmo_workforce_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE row_j jsonb; n int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  FOR row_j IN SELECT value FROM jsonb_array_elements(coalesce(p -> 'rows','[]'::jsonb)) LOOP
    INSERT INTO public.pmo_workforce_plan (skill,period,demand_fte,supply_fte,contractor_fte,skill_level,required_level,successors,critical_roles,scenario,updated_by)
    VALUES (row_j->>'skill',row_j->>'period',(row_j->>'demand_fte')::numeric,(row_j->>'supply_fte')::numeric,(row_j->>'contractor_fte')::numeric,
      (row_j->>'skill_level')::numeric,(row_j->>'required_level')::numeric,(row_j->>'successors')::int,(row_j->>'critical_roles')::int,
      coalesce(p->>'scenario','base'),public.app_actor())
    ON CONFLICT (scenario,skill,period) DO UPDATE SET demand_fte=EXCLUDED.demand_fte,supply_fte=EXCLUDED.supply_fte,contractor_fte=EXCLUDED.contractor_fte,
      skill_level=EXCLUDED.skill_level,required_level=EXCLUDED.required_level,successors=EXCLUDED.successors,critical_roles=EXCLUDED.critical_roles,updated_by=EXCLUDED.updated_by,updated_at=now();
    n := n + 1;
  END LOOP;
  PERFORM public.log_audit_write('pmo_workforce_save','pmo_workforce',coalesce(p->>'scenario','base'),NULL,jsonb_build_object('rows',n),btrim(p->>'reason'));
  RETURN jsonb_build_object('scenario',coalesce(p->>'scenario','base'),'rows_saved',n);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_goals_alignment_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'title_en'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('goal_id',g.id,'title_en',g.title_en,'title_ar',g.title_ar,'status',g.status,
      'investments',(SELECT count(*) FROM public.pmo_business_cases b WHERE b.goal_id = g.id),
      'funding_sources',(SELECT count(DISTINCT b.funding_source_id) FROM public.pmo_business_cases b WHERE b.goal_id = g.id AND b.funding_source_id IS NOT NULL),
      'benefits',(SELECT count(*) FROM public.pmo_benefit_goal_links l WHERE l.goal_id = g.id),
      'projects',(SELECT count(*) FROM public.goal_links gl WHERE gl.goal_id = g.id AND gl.kind = 'project'),
      'key_result_progress_pct',(SELECT CASE WHEN count(*) FILTER (WHERE kr.target > 0) = 0 THEN NULL
        ELSE round(100 * avg(least(kr."current" / kr.target, 1)) FILTER (WHERE kr.target > 0), 2) END
        FROM public.goal_key_results kr WHERE kr.goal_id = g.id)) AS x
    FROM public.goals g) s);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_reprioritization_json() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb) FROM public.pmo_reprioritization_proposals r $$;
CREATE OR REPLACE FUNCTION public.pmo_reprioritization_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_reprioritization_proposals;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  INSERT INTO public.pmo_reprioritization_proposals (trigger_kind,candidates,proposal,created_by)
  VALUES (p->>'trigger',p->'candidates',p->'proposal',public.app_actor()) RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_reprioritization_propose','pmo_reprioritization',r.id::text,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;
CREATE OR REPLACE FUNCTION public.pmo_reprioritization_decide(p_id uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_reprioritization_proposals;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  UPDATE public.pmo_reprioritization_proposals SET status = p->>'decision', decided_by = public.app_actor(), decided_at = now(), decision_note = p->>'note'
   WHERE id = p_id AND status = 'proposed' RETURNING * INTO r;
  IF r.id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail','Proposal is not awaiting a human decision.')); END IF;
  -- The human decision lands in the one decision register (11620).
  INSERT INTO public.pmo_decision_register (kind,subject_key,decided_by,outcome,rationale,evidence_links)
  VALUES ('reprioritization', r.id::text, public.app_actor(), p->>'decision', btrim(p->>'reason'), '[]'::jsonb);
  PERFORM public.log_audit_write('pmo_reprioritization_decide','pmo_reprioritization',r.id::text,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;

DO $$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_business_cases','pmo_readiness_assessments','pmo_workforce_plan','pmo_reprioritization_proposals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['pmo_governance_settings_json()','admin_save_pmo_governance_settings(jsonb,text,integer)',
    'pmo_business_cases_json()','pmo_business_case_save(jsonb)','pmo_readiness_json()','pmo_readiness_save(jsonb)',
    'pmo_gate_assurance_json(text)','pmo_gate_assurance_save(jsonb)','pmo_decision_register_json()','pmo_decision_register_save(jsonb)',
    'pmo_workforce_json(text)','pmo_workforce_save(jsonb)','pmo_goals_alignment_json()','pmo_reprioritization_json()',
    'pmo_reprioritization_save(jsonb)','pmo_reprioritization_decide(uuid,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f); END IF;
  END LOOP;
END $$;

-- Settings registry declaration for pmo.governance (completeness stays empty)
-- and the data-reset classification of the governance tables: business
-- cases, readiness assessments and reprioritization proposals are
-- operational records deleted with the sites part; the workforce plan is
-- already classified by 11621.


DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_business_cases', 'pmo_readiness_assessments', 'pmo_reprioritization_proposals'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF to_regclass('public.' || t) IS NOT NULL AND position('''' || t || '''' IN def) = 0 THEN
      IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
      EXECUTE replace(def, '(''baseline_entries'', ''delete''',
        '(''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
    END IF;
  END LOOP;
END $$;
