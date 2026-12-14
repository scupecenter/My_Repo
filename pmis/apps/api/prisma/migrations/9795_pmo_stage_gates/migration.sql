-- 9795_pmo_stage_gates (PMO-03, contract 0.15.9906): stage gates + decision rights + maturity ladder.
-- Mirror: db/sql/9795_pmo_stage_gates.sql (kept byte-identical).
--
-- WHAT THIS ADDS. Five seeded gates (idea, business case, plan, execution, closure) with entry and exit
-- evidence; one documented decision (go, kill, hold, recycle) per gate moves a project or a site, and the
-- latest decision per gate is the state. Decision rights read the live PMO type setting `pmo.type`
-- (starts controlling; the editor is PMO-13, #3865): System Admins always decide; a gate with an attached
-- quorum policy is decided by its voters through the existing quorum engine (area `pmo_stage_gate`,
-- approval_quorum_evaluate/vote, migration 9120); under Strategic the portfolio gates stay with System
-- Admins; under Supportive the linked goal owner decides, or a settings admin, and exit evidence is
-- guidance, not a compliance gate; under Controlling the PMO approves and a passed gate is locked;
-- under Directive the PMO decides and manages directly, so it may hold or recycle a passed gate to
-- reopen it. Every feature and setting stays available in every type, and switching the type loses
-- nothing: decisions are append-only and the type is read live on every call. A recorded decision is
-- delivered through the unified notification engine (notify_emit, migration 4919, title dedupe) to
-- the System Admins, the linked goal owner and the attached quorum voters, except the decider.
-- Decisions may link an existing goal (OKRs, migration 4245) and the state carries its health.
-- Maturity ladder 1-5 with an editable target (default 3). No new permission key, role or grant.
--
-- REUSE (nothing rebuilt). The quorum engine (#3528, 9120/9124) decides nothing here by itself: gates
-- attach a policy by id and reuse approval_quorum_evaluate for the backing and approval_quorum_vote for
-- the votes. The permission engine (#1940, 2970/2971) is reused through app_actor_is_admin,
-- app_actor_is_system_admin and app_actor_region_filter. The goals engine (4245) is reused through
-- goal_can_read and goal_health. The type itself is NOT defined here: pmo_type() reads the `pmo.type`
-- setting exactly as PMO-13 defines it (a jsonb string, "controlling" by default) and falls back to
-- controlling when the row is missing or unreadable, so this migration works before and after PMO-13
-- merges; PMO-13 owns the editor and the pmo_type_get/pmo_type_set doors.
--
-- GOVERNANCE LIMITS + EMITTER (architecture P4/P5, 2026-12-12). A 'go' decision whose evidence names
-- amount/currency/delegation_role, a deviation (cost/schedule/scope/benefit) or risk_exposure/reserve_pct
-- is checked through the ONE limits doors of #3865 (pmo_delegation_check / pmo_tolerance_check /
-- pmo_risk_check) when they exist; enforcement is OFF by default there, so nothing changes until an
-- admin activates it, and kill/hold/recycle are never blocked by a limit (stopping work needs no
-- delegation). After the decision is recorded it is emitted to the ONE orchestration intake (#3471
-- automation_emit_event, pmo/gate_decided, canonical occurrence_key 'gate-decision:<id>') when that
-- door exists; intake OFF makes it a no-op. Both seams are to_regprocedure-guarded: merge-order safe,
-- no duplicate limit table, queue or dedupe store here.
--
-- The four tables are governance config plus a decision audit trail: all 'keep' in data_reset_plan.
-- Decisions are append-only (trigger, shaped like approval_quorum_votes_immutable in 9120).

-- PMO type owned solely by #3865 (seed/write/enum); gates are consumers only, no seed here.

-- The maturity target (this migration owns the key; the editor is admin_set_pmo_maturity below).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.maturity', '{"target_level": 3}'::jsonb, 'PMO maturity target level, 1 to 5 (PMO-03, migration 9795).', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_maturity ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_maturity_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_maturity_delete ON settings;
CREATE TRIGGER b_settings_pmo_maturity BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.maturity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_maturity_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.maturity' OR NEW.key = 'pmo.maturity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_maturity_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.maturity') EXECUTE FUNCTION settings_guarded_keys();

-- One stage gate. entry_evidence and exit_evidence are arrays of
-- {key, label_en, label_ar} — the evidence a decision must name.
CREATE TABLE IF NOT EXISTS public.pmo_stage_gate_definitions (
  gate_key text PRIMARY KEY,
  sequence integer NOT NULL CHECK (sequence >= 1 AND sequence <= 100),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) >= 1 AND char_length(name_en) <= 160),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) >= 1 AND char_length(name_ar) <= 160),
  portfolio_gate boolean NOT NULL DEFAULT false,
  entry_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  exit_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  quorum_policy_id uuid REFERENCES public.approval_quorum_policies (id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pmo_stage_gate_definitions
  (gate_key, sequence, name_en, name_ar, portfolio_gate, entry_evidence, exit_evidence) VALUES
  ('idea', 1, 'Idea', 'فكرة', true,
   '[{"key": "problem_statement", "label_en": "Problem statement", "label_ar": "بيان المشكلة"}, {"key": "sponsor_named", "label_en": "Sponsor named", "label_ar": "تسمية الراعي"}]'::jsonb,
   '[{"key": "idea_screened", "label_en": "Idea screened", "label_ar": "فحص الفكرة"}, {"key": "sponsor_confirmed", "label_en": "Sponsor confirmed", "label_ar": "تأكيد الراعي"}]'::jsonb),
  ('business_case', 2, 'Business case', 'دراسة الجدوى', true,
   '[{"key": "business_case_draft", "label_en": "Business case draft", "label_ar": "مسودة دراسة الجدوى"}, {"key": "benefits_outline", "label_en": "Benefits outline", "label_ar": "مخطط الفوائد"}, {"key": "cost_estimate", "label_en": "Cost estimate", "label_ar": "تقدير التكلفة"}]'::jsonb,
   '[{"key": "business_case_approved", "label_en": "Business case approved", "label_ar": "اعتماد دراسة الجدوى"}, {"key": "benefits_baselined", "label_en": "Benefits baselined", "label_ar": "تثبيت خط أساس الفوائد"}]'::jsonb),
  ('plan', 3, 'Plan', 'الخطة', false,
   '[{"key": "plan_draft", "label_en": "Plan draft", "label_ar": "مسودة الخطة"}, {"key": "schedule_baseline", "label_en": "Schedule baseline", "label_ar": "خط أساس الجدول"}, {"key": "budget_baseline", "label_en": "Budget baseline", "label_ar": "خط أساس الميزانية"}]'::jsonb,
   '[{"key": "plan_approved", "label_en": "Plan approved", "label_ar": "اعتماد الخطة"}, {"key": "resources_committed", "label_en": "Resources committed", "label_ar": "تخصيص الموارد"}]'::jsonb),
  ('execution', 4, 'Execution', 'التنفيذ', false,
   '[{"key": "execution_started", "label_en": "Execution started", "label_ar": "بدء التنفيذ"}, {"key": "progress_reports", "label_en": "Progress reports", "label_ar": "تقارير التقدم"}]'::jsonb,
   '[{"key": "deliverables_accepted", "label_en": "Deliverables accepted", "label_ar": "قبول المخرجات"}, {"key": "benefits_tracking_started", "label_en": "Benefits tracking started", "label_ar": "بدء تتبع الفوائد"}]'::jsonb),
  ('closure', 5, 'Closure', 'الإغلاق', true,
   '[{"key": "closure_report", "label_en": "Closure report", "label_ar": "تقرير الإغلاق"}, {"key": "lessons_captured", "label_en": "Lessons captured", "label_ar": "توثيق الدروس"}]'::jsonb,
   '[{"key": "benefits_realised_or_handed_over", "label_en": "Benefits realised or handed over", "label_ar": "تحقق الفوائد أو تسليمها"}, {"key": "project_closed", "label_en": "Project closed", "label_ar": "إغلاق المشروع"}]'::jsonb)
ON CONFLICT (gate_key) DO NOTHING;

-- One documented gate decision. Append-only: the latest decision per gate is the state.
CREATE TABLE IF NOT EXISTS public.pmo_stage_gate_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_key text NOT NULL REFERENCES public.pmo_stage_gate_definitions (gate_key) ON DELETE RESTRICT,
  subject_kind text NOT NULL CHECK (subject_kind IN ('project', 'site')),
  subject_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  decision text NOT NULL CHECK (decision IN ('go', 'kill', 'hold', 'recycle')),
  goal_id uuid REFERENCES public.goals (id) ON DELETE RESTRICT,
  decided_by uuid REFERENCES public.users (id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL CHECK (char_length(btrim(note)) >= 3 AND char_length(note) <= 2000),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  quorum_evaluation jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gate_key, subject_kind, subject_id, round)
);
CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_subject_idx
  ON public.pmo_stage_gate_decisions (subject_kind, subject_id, decided_at);
CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_goal_idx
  ON public.pmo_stage_gate_decisions (goal_id) WHERE goal_id IS NOT NULL;

-- The maturity ladder. criteria is an object of {key: description} per level.
CREATE TABLE IF NOT EXISTS public.pmo_maturity_levels (
  level integer PRIMARY KEY CHECK (level >= 1 AND level <= 5),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) >= 1 AND char_length(name_en) <= 160),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) >= 1 AND char_length(name_ar) <= 160),
  criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pmo_maturity_levels (level, name_en, name_ar, criteria) VALUES
  (1, 'Initial', 'ابتدائي',
   '{"process": "Work happens case by case, with no shared process.", "governance": "Decisions are undocumented.", "reporting": "Status is reported when asked."}'::jsonb),
  (2, 'Repeatable', 'متكرر',
   '{"process": "The main steps are repeated the same way each time.", "governance": "Gate decisions are recorded.", "reporting": "Status is reported on a schedule."}'::jsonb),
  (3, 'Defined', 'محدد',
   '{"process": "One documented process covers every project.", "governance": "Every gate has entry and exit evidence.", "reporting": "One dashboard shows every project."}'::jsonb),
  (4, 'Managed', 'مدار',
   '{"process": "Performance is measured against the plan.", "governance": "Decisions follow the live PMO type.", "reporting": "Deviations trigger a review."}'::jsonb),
  (5, 'Optimizing', 'محسّن',
   '{"process": "Lessons change the process itself.", "governance": "The ladder target is reviewed every cycle.", "reporting": "Benefits realised are tracked to closure."}'::jsonb)
ON CONFLICT (level) DO NOTHING;

-- One maturity assessment of a project or a site.
CREATE TABLE IF NOT EXISTS public.pmo_maturity_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN ('project', 'site')),
  subject_id uuid NOT NULL,
  level integer NOT NULL REFERENCES public.pmo_maturity_levels (level) ON DELETE RESTRICT,
  assessed_by uuid REFERENCES public.users (id) ON DELETE RESTRICT,
  assessed_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL CHECK (char_length(btrim(note)) >= 3 AND char_length(note) <= 2000),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_maturity_assessments_subject_idx
  ON public.pmo_maturity_assessments (subject_kind, subject_id, assessed_at);

CREATE OR REPLACE FUNCTION pmo_stage_gates_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_stage_gate_definitions', 'pmo_maturity_levels'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_touch', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION pmo_stage_gates_touch()',
      t || '_touch', t);
  END LOOP;
END $$;

-- Append-only guard, shaped like approval_quorum_votes_immutable (9120): not SECURITY
-- DEFINER, so current_user is the deleter; only the running data reset
-- (pmis_reset_owner inside data_reset_core, marker held) may delete a decision.
-- Every UPDATE, and every other DELETE, is refused.
CREATE OR REPLACE FUNCTION pmo_stage_gate_decisions_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'stage gate decisions are append-only' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS pmo_stage_gate_decisions_immutable ON pmo_stage_gate_decisions;
CREATE TRIGGER pmo_stage_gate_decisions_immutable BEFORE UPDATE OR DELETE ON pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION pmo_stage_gate_decisions_immutable();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_stage_gate_definitions', 'pmo_stage_gate_decisions',
    'pmo_maturity_levels', 'pmo_maturity_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- The live PMO type. The setting value is a jsonb string ("supportive", "controlling", "directive" or
-- "strategic"), exactly as PMO-13 (migration 9612, pmo_type_get) writes and reads it. A missing row, a
-- value of another shape, or an unknown word reads as the default, controlling.
CREATE OR REPLACE FUNCTION public.pmo_type() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'pmo.type'
      AND jsonb_typeof(value) = 'string'), ''); -- null until #3865 merges; no local default/enum copy
$$;

-- The quorum subject of one gate of one subject. Votes are cast against this id (subject_type and
-- area pmo_stage_gate), so an approval earned at one gate never carries to another gate of the same
-- subject, nor to the same gate of another subject kind. Decision rights and the gate state expose
-- it as quorum_subject_id, next to next_round.
CREATE OR REPLACE FUNCTION public.pmo_gate_quorum_subject(p_gate_key text, p_subject_kind text, p_subject_id uuid)
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT md5('pmo_stage_gate:' || p_gate_key || ':' || p_subject_kind || ':' || p_subject_id::text)::uuid;
$$;

CREATE OR REPLACE FUNCTION public.pmo_stage_gate_definitions_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'gate_key', gate_key, 'sequence', sequence, 'name_en', name_en, 'name_ar', name_ar,
    'portfolio_gate', portfolio_gate, 'entry_evidence', entry_evidence, 'exit_evidence', exit_evidence,
    'quorum_policy_id', quorum_policy_id, 'is_active', is_active, 'updated_at', updated_at)
    ORDER BY sequence), '[]'::jsonb)
  FROM public.pmo_stage_gate_definitions;
$$;

CREATE OR REPLACE FUNCTION public.pmo_maturity_levels_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'level', level, 'name_en', name_en, 'name_ar', name_ar, 'criteria', criteria)
    ORDER BY level), '[]'::jsonb)
  FROM public.pmo_maturity_levels;
$$;

-- Canonical PMO settings doors (architecture priority 1, 2026-12-12).
-- ONE definition of pmo_settings_json() / admin_save_pmo_settings(jsonb,text,integer):
-- the canonical text lives in #3916 (migration 9677); the identical text is carried in
-- #3863 (9612), #3871 (9795) and #3913 (9643) only so each of those branches applies
-- standalone before #3916 merges. Whichever copy applies last, the live functions are
-- byte-identical, so no section is ever silently overwritten by a divergent definition.
-- The document is the union of the three former documents, one home per section:
--   pmo.settings  -> version + export/allocation/reports/rounding/reconciliation/
--                    strategy/contracts/metrics (#3913)
--   pmo.demand    -> pmo_type (live from pmo.type), scoring_criteria, funding_ceiling,
--                    min_total_score, demand_version (#3863, threshold #3916/9675);
--                    served only to admin.settings viewers, as before
--   pmo.maturity  -> type, maturity_target_level, definitions, levels, can_edit,
--                    maturity_version (#3871)
-- admin_save_pmo_settings dispatches on payload shape: a demand payload
-- (pmo_type/scoring_criteria/funding_ceiling/min_total_score) writes pmo.demand under
-- the System Admin rule; a sections payload writes pmo.settings under the
-- admin.settings-edit rule. A payload mixing both is refused, so the single
-- If-Match version always names exactly one document. Extra keys already stored in
-- pmo.demand (for example min_total_score from 9675) are preserved on save.
CREATE OR REPLACE FUNCTION public.pmo_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  doc jsonb; demand jsonb; mat jsonb; mat_at timestamptz; mat_by uuid; live_type text;
  defs jsonb := '[]'::jsonb; lvls jsonb := '[]'::jsonb; target int;
  can_demand boolean;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- #3913 document (pmo.settings), documented defaults when the row is missing.
  SELECT jsonb_build_object(
    'version', coalesce((value ->> 'version')::int, 0),
    'export', coalesce(value -> 'export', '{"default_format":"xlsx","notify_on_done":false,"include_audit":false}'::jsonb),
    'allocation', coalesce(value -> 'allocation', '{"default_weekly_hours":40,"allow_overload":false}'::jsonb),
    'reports', coalesce(value -> 'reports', '{"default_scope":"all","include_unverified":false}'::jsonb),
    'rounding', coalesce(value -> 'rounding', '{"deviation_bound":0.01}'::jsonb),
    'reconciliation', coalesce(value -> 'reconciliation', '{"enabled":true}'::jsonb),
    'strategy', coalesce(value -> 'strategy', '{"fit_weight":30}'::jsonb),
    'contracts', coalesce(value -> 'contracts', '{"contractor_freshness_days":365}'::jsonb),
    'metrics', coalesce(value -> 'metrics', '{"scope_default":"all"}'::jsonb),
    'portfolio', coalesce(value -> 'portfolio', '{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}'::jsonb),
    'updated_at', updated_at,
    'updated_by', updated_by)
  INTO doc FROM public.settings WHERE key = 'pmo.settings';
  doc := coalesce(doc, jsonb_build_object('version', 0,
    'export', '{"default_format":"xlsx","notify_on_done":false,"include_audit":false}'::jsonb,
    'allocation', '{"default_weekly_hours":40,"allow_overload":false}'::jsonb,
    'reports', '{"default_scope":"all","include_unverified":false}'::jsonb,
    'rounding', '{"deviation_bound":0.01}'::jsonb,
    'reconciliation', '{"enabled":true}'::jsonb,
    'strategy', '{"fit_weight":30}'::jsonb,
    'contracts', '{"contractor_freshness_days":365}'::jsonb,
    'metrics', '{"scope_default":"all"}'::jsonb,
    'portfolio', '{"operator_enabled":false,"operator_can_manage_members":false,"operator_can_assign_projects":false,"operator_can_assign_sites":false}'::jsonb,
    'updated_at', NULL::timestamptz,
    'updated_by', NULL::uuid));
  -- #3871 document (pmo.maturity + stage-gate definitions/levels when present).
  SELECT value, updated_at, updated_by INTO mat, mat_at, mat_by FROM public.settings WHERE key = 'pmo.maturity';
  target := coalesce(nullif((mat ->> 'target_level'), '')::int, 3);
  IF target < 1 OR target > 5 THEN target := 3; END IF;
  IF to_regprocedure('public.pmo_stage_gate_definitions_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_stage_gate_definitions_json()' INTO defs;
  END IF;
  IF to_regprocedure('public.pmo_maturity_levels_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.pmo_maturity_levels_json()' INTO lvls;
  END IF;
  SELECT s.value #>> '{}' INTO live_type FROM public.settings s WHERE s.key = 'pmo.type';
  doc := doc || jsonb_build_object(
    'type', CASE WHEN live_type IN ('supportive', 'controlling', 'directive', 'strategic') THEN live_type ELSE NULL END,
    'maturity_target_level', target,
    'maturity_version', public.settings_etag('pmo.maturity'),
    'maturity_updated_at', mat_at,
    'maturity_updated_by', mat_by,
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'definitions', coalesce(defs, '[]'::jsonb),
    'levels', coalesce(lvls, '[]'::jsonb));
  -- #3863 document (pmo.demand), admin.settings viewers only, as before.
  can_demand := public.app_actor_is_admin('admin.settings', 'view')
             OR public.app_actor_is_admin('admin.settings', 'edit');
  IF can_demand THEN
    SELECT value INTO demand FROM public.settings WHERE key = 'pmo.demand';
    demand := coalesce(demand, '{}'::jsonb);
    doc := doc || jsonb_build_object(
      'pmo_type', CASE WHEN live_type IN ('supportive', 'controlling', 'directive', 'strategic')
                       THEN live_type ELSE 'controlling' END,
      'scoring_criteria', coalesce(demand -> 'scoring_criteria', '[]'::jsonb),
      'funding_ceiling', demand -> 'funding_ceiling',
      'min_total_score', coalesce((demand ->> 'min_total_score')::numeric, 3.00),
      'demand_version', coalesce((demand ->> 'version')::int, 1));
  END IF;
  RETURN doc;
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_pmo_settings(p_json jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor(); cur jsonb; before jsonb; after jsonb; v int;
  errs jsonb := '[]'::jsonb; crit jsonb; codes text[] := '{}'; w int := 0; c jsonb;
  ceiling numeric; live_type text; nv jsonb; is_demand boolean; is_sections boolean;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_json IS NULL OR jsonb_typeof(p_json) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'A settings document is required.'))));
  END IF;
  is_demand := p_json ?| ARRAY['pmo_type', 'scoring_criteria', 'funding_ceiling', 'min_total_score'];
  is_sections := p_json ?| ARRAY['export', 'allocation', 'reports', 'rounding', 'reconciliation', 'strategy', 'contracts', 'metrics', 'portfolio'];
  IF is_demand AND is_sections THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Save the demand settings and the PMO sections separately; one version names one document.'))));
  END IF;
  IF is_demand THEN
    -- #3863 write: System Admin only, criteria weights add to 100, type has one home.
    IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
      RAISE EXCEPTION 'pmo demand settings: System Admin only' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT (p_json ? 'pmo_type') OR NOT (p_json ? 'scoring_criteria') OR NOT (p_json ? 'funding_ceiling') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'pmo_type, scoring_criteria and funding_ceiling are required.'))));
    END IF;
    IF NOT ((p_json ->> 'pmo_type') IN ('supportive', 'controlling', 'directive', 'strategic')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/pmo_type', 'code', 'invalid', 'message', 'supportive, controlling, directive or strategic.'))));
    END IF;
    SELECT s.value #>> '{}' INTO live_type FROM public.settings s WHERE s.key = 'pmo.type';
    IF live_type IN ('supportive', 'controlling', 'directive', 'strategic')
       AND (p_json ->> 'pmo_type') <> live_type THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/pmo_type', 'code', 'invalid', 'message', 'The PMO type lives in the PMO type settings (PMO-13); change it there.'))));
    END IF;
    crit := p_json -> 'scoring_criteria';
    IF jsonb_typeof(crit) <> 'array' OR jsonb_array_length(crit) < 1 OR jsonb_array_length(crit) > 12 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria', 'code', 'invalid', 'message', '1 to 12 criteria.'))));
    END IF;
    FOR c IN SELECT jsonb_array_elements(crit) LOOP
      IF (c ->> 'code') IS NULL OR (c ->> 'code') !~ '^[a-z][a-z0-9_]{1,40}$' OR (c ->> 'code') = ANY (codes) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/code', 'code', 'invalid', 'message', 'Each criterion needs a unique code such as strategic_fit.'))));
      END IF;
      codes := codes || (c ->> 'code');
      IF (c ->> 'label_en') IS NULL OR char_length(btrim(c ->> 'label_en')) < 1 OR char_length(c ->> 'label_en') > 80 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/label_en', 'code', 'invalid', 'message', 'Each criterion needs a label of 1 to 80 characters.'))));
      END IF;
      IF (c ->> 'weight') IS NULL OR (c ->> 'weight')::int < 1 OR (c ->> 'weight')::int > 100 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria/weight', 'code', 'out_of_range', 'message', 'Each weight is 1 to 100.'))));
      END IF;
      w := w + (c ->> 'weight')::int;
    END LOOP;
    IF w <> 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scoring_criteria', 'code', 'invalid', 'message', 'The weights must add to 100.'))));
    END IF;
    ceiling := (p_json ->> 'funding_ceiling')::numeric;
    IF ceiling IS NOT NULL AND ceiling < 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_ceiling', 'code', 'out_of_range', 'message', 'The ceiling is 0 or more, or empty for no ceiling.'))));
    END IF;
    IF (p_json ->> 'min_total_score') IS NOT NULL
       AND ((p_json ->> 'min_total_score')::numeric < 0 OR (p_json ->> 'min_total_score')::numeric > 5) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/min_total_score', 'code', 'out_of_range', 'message', 'The minimum score is 0 to 5 (0 disables the minimum).'))));
    END IF;
    INSERT INTO public.settings (key, value, description, updated_at)
      VALUES ('pmo.demand', '{"version":1}'::jsonb, 'PMO demand settings (canonical door, migration 9677).', now())
      ON CONFLICT (key) DO NOTHING;
    SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'pmo.demand' FOR UPDATE;
    v := coalesce((cur ->> 'version')::int, 1);
    IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := cur;
    -- Preserve every other stored key (min_total_score from 9675 above all):
    -- a save never silently drops a setting another migration added.
    nv := coalesce(cur, '{}'::jsonb) || jsonb_build_object(
      'scoring_criteria', crit, 'funding_ceiling', ceiling, 'version', v + 1)
      || CASE WHEN p_json ? 'min_total_score'
              THEN jsonb_build_object('min_total_score', (p_json ->> 'min_total_score')::numeric)
              ELSE '{}'::jsonb END;
    UPDATE public.settings SET value = nv, updated_by = a, updated_at = clock_timestamp() WHERE key = 'pmo.demand';
    PERFORM public.log_audit_write('pmo_settings_update', 'setting', 'pmo.demand', before, nv, btrim(p_reason));
    RETURN public.pmo_settings_json();
  END IF;
  -- #3913 write: the pmo.settings sections, admin.settings edit, partial merge.
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('pmo.settings', '{"version":0}'::jsonb, 'PMO settings document (migration 9643).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.settings' FOR UPDATE;
  cur := public.pmo_settings_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (p_json -> 'export' ->> 'default_format') IS NOT NULL AND (p_json -> 'export' ->> 'default_format') NOT IN ('xlsx', 'csv') THEN
    errs := errs || public.reg_err_item('/export/default_format', 'invalid', 'xlsx or csv.');
  END IF;
  IF (p_json -> 'allocation' ->> 'default_weekly_hours') IS NOT NULL AND ((p_json -> 'allocation' ->> 'default_weekly_hours')::numeric < 1 OR (p_json -> 'allocation' ->> 'default_weekly_hours')::numeric > 168) THEN
    errs := errs || public.reg_err_item('/allocation/default_weekly_hours', 'invalid', '1 to 168 hours.');
  END IF;
  IF (p_json -> 'rounding' ->> 'deviation_bound') IS NOT NULL AND ((p_json -> 'rounding' ->> 'deviation_bound')::numeric < 0 OR (p_json -> 'rounding' ->> 'deviation_bound')::numeric > 1) THEN
    errs := errs || public.reg_err_item('/rounding/deviation_bound', 'invalid', '0 to 1.');
  END IF;
  IF (p_json -> 'strategy' ->> 'fit_weight') IS NOT NULL AND ((p_json -> 'strategy' ->> 'fit_weight')::numeric < 0 OR (p_json -> 'strategy' ->> 'fit_weight')::numeric > 100) THEN
    errs := errs || public.reg_err_item('/strategy/fit_weight', 'invalid', '0 to 100.');
  END IF;
  IF (p_json -> 'contracts' ->> 'contractor_freshness_days') IS NOT NULL AND ((p_json -> 'contracts' ->> 'contractor_freshness_days')::numeric < 1 OR (p_json -> 'contracts' ->> 'contractor_freshness_days')::numeric > 3650) THEN
    errs := errs || public.reg_err_item('/contracts/contractor_freshness_days', 'invalid', '1 to 3650 days.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
      'version', v + 1,
      'export', (cur -> 'export') || coalesce(p_json -> 'export', '{}'::jsonb),
      'allocation', (cur -> 'allocation') || coalesce(p_json -> 'allocation', '{}'::jsonb),
      'reports', (cur -> 'reports') || coalesce(p_json -> 'reports', '{}'::jsonb),
      'rounding', (cur -> 'rounding') || coalesce(p_json -> 'rounding', '{}'::jsonb),
      'reconciliation', (cur -> 'reconciliation') || coalesce(p_json -> 'reconciliation', '{}'::jsonb),
      'strategy', (cur -> 'strategy') || coalesce(p_json -> 'strategy', '{}'::jsonb),
      'contracts', (cur -> 'contracts') || coalesce(p_json -> 'contracts', '{}'::jsonb),
      'metrics', (cur -> 'metrics') || coalesce(p_json -> 'metrics', '{}'::jsonb),
      'portfolio', (cur -> 'portfolio') || coalesce(p_json -> 'portfolio', '{}'::jsonb)),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'pmo.settings';
  after := public.pmo_settings_json();
  PERFORM public.log_audit_write('pmo_settings_update', 'setting', 'pmo.settings', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- Guarded write: set the maturity target (settings edit for all regions, reason, If-Match, audited).
CREATE OR REPLACE FUNCTION public.admin_set_pmo_maturity(p_target integer, p_reason text, p_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_target IS NULL OR p_target < 1 OR p_target > 5 THEN
    RAISE EXCEPTION 'target_level must be between 1 and 5' USING ERRCODE = 'check_violation'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.maturity' FOR UPDATE;
  cur := public.pmo_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'maturity_version')::integer THEN
    PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || jsonb_build_object('target_level', p_target),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.maturity';
  res := public.pmo_settings_json();
  PERFORM public.log_audit_write('pmo_maturity_update', 'setting', 'pmo.maturity',
    jsonb_build_object('target_level', (cur ->> 'maturity_target_level')::int),
    jsonb_build_object('target_level', p_target), btrim(p_reason));
  RETURN res;
END $$;

-- Guarded write: save one stage gate definition (settings edit, audited). The gate key is stable; a
-- gate with a quorum policy must name an active policy of area pmo_stage_gate.
CREATE OR REPLACE FUNCTION public.pmo_stage_gate_definition_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_stage_gate_definitions%ROWTYPE; before jsonb;
  k text := btrim(coalesce(p_body ->> 'gate_key', ''));
  seq int := (p_body ->> 'sequence')::int;
  qid uuid := nullif(p_body ->> 'quorum_policy_id', '')::uuid;
  ev text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF k = '' OR char_length(k) > 80 OR k !~ '^[a-z][a-z0-9_]*$' THEN
    RAISE EXCEPTION 'gate_key must be a lowercase key' USING ERRCODE = 'check_violation'; END IF;
  IF seq IS NULL OR seq < 1 OR seq > 100 THEN
    RAISE EXCEPTION 'sequence must be between 1 and 100' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(btrim(coalesce(p_body ->> 'name_en', ''))) < 1
     OR char_length(coalesce(p_body ->> 'name_en', '')) > 160
     OR char_length(btrim(coalesce(p_body ->> 'name_ar', ''))) < 1
     OR char_length(coalesce(p_body ->> 'name_ar', '')) > 160 THEN
    RAISE EXCEPTION 'name_en and name_ar are required' USING ERRCODE = 'check_violation'; END IF;
  FOREACH ev IN ARRAY ARRAY['entry_evidence', 'exit_evidence'] LOOP
    IF jsonb_typeof(p_body -> ev) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION '% must be an array', ev USING ERRCODE = 'check_violation'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> ev) e
               WHERE jsonb_typeof(e) <> 'object'
                 OR char_length(btrim(coalesce(e ->> 'key', ''))) < 1
                 OR char_length(btrim(coalesce(e ->> 'label_en', ''))) < 1) THEN
      RAISE EXCEPTION '% items need a key and label_en', ev USING ERRCODE = 'check_violation'; END IF;
    IF (SELECT count(*) FROM (SELECT DISTINCT e ->> 'key' AS key FROM jsonb_array_elements(p_body -> ev) e) d)
       <> jsonb_array_length(p_body -> ev) THEN
      RAISE EXCEPTION '% keys must be unique', ev USING ERRCODE = 'check_violation'; END IF;
  END LOOP;
  IF qid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.approval_quorum_policies
                                     WHERE id = qid AND is_active AND area = 'pmo_stage_gate') THEN
    RAISE EXCEPTION 'quorum policy must be an active policy of area pmo_stage_gate' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO r FROM public.pmo_stage_gate_definitions WHERE gate_key = k;
  IF FOUND THEN before := to_jsonb(r); END IF;
  INSERT INTO public.pmo_stage_gate_definitions
    (gate_key, sequence, name_en, name_ar, portfolio_gate, entry_evidence, exit_evidence, quorum_policy_id, is_active)
  VALUES (k, seq, btrim(p_body ->> 'name_en'), btrim(p_body ->> 'name_ar'),
    coalesce((p_body ->> 'portfolio_gate')::boolean, false),
    p_body -> 'entry_evidence', p_body -> 'exit_evidence', qid,
    coalesce((p_body ->> 'is_active')::boolean, true))
  ON CONFLICT (gate_key) DO UPDATE SET sequence = EXCLUDED.sequence, name_en = EXCLUDED.name_en,
    name_ar = EXCLUDED.name_ar, portfolio_gate = EXCLUDED.portfolio_gate,
    entry_evidence = EXCLUDED.entry_evidence, exit_evidence = EXCLUDED.exit_evidence,
    quorum_policy_id = EXCLUDED.quorum_policy_id, is_active = EXCLUDED.is_active
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_stage_gate_definition_save', 'stage_gate_definition', k,
    before, to_jsonb(r), btrim(coalesce(p_body ->> 'reason', '')));
  RETURN jsonb_build_object('gate_key', r.gate_key, 'sequence', r.sequence,
    'name_en', r.name_en, 'name_ar', r.name_ar, 'portfolio_gate', r.portfolio_gate,
    'entry_evidence', r.entry_evidence, 'exit_evidence', r.exit_evidence,
    'quorum_policy_id', r.quorum_policy_id, 'is_active', r.is_active, 'updated_at', r.updated_at);
END $$;

-- One decision row as JSON, with the decider's name.
CREATE OR REPLACE FUNCTION public.pmo_stage_gate_decision_json(p_dec public.pmo_stage_gate_decisions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p_dec.id, 'gate_key', p_dec.gate_key, 'subject_kind', p_dec.subject_kind,
    'subject_id', p_dec.subject_id, 'round', p_dec.round, 'decision', p_dec.decision, 'goal_id', p_dec.goal_id,
    'decided_by', p_dec.decided_by, 'decided_by_name', u.display_name, 'decided_at', p_dec.decided_at,
    'note', p_dec.note, 'evidence', p_dec.evidence, 'quorum_evaluation', p_dec.quorum_evaluation,
    'created_at', p_dec.created_at)
  FROM (SELECT 1) one LEFT JOIN public.users u ON u.id = p_dec.decided_by;
$$;

-- The approver role the caller actually holds for a gate, derived server-side
-- (never taken from the request): System Admin, the linked goal owner under
-- Supportive (project_manager), a settings admin for all regions (pmo), or —
-- in quorum mode — the collective required role of the live type, because the
-- quorum, not one voter, is the approver. Anyone else is 'viewer' (no rights).
CREATE OR REPLACE FUNCTION public.pmo_gate_actor_role(p_gate_key text, p_goal_id uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); def public.pmo_stage_gate_definitions%ROWTYPE;
  pol public.approval_quorum_policies%ROWTYPE; t text := public.pmo_type();
BEGIN
  IF actor IS NULL THEN RETURN 'viewer'; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN 'system_admin'; END IF;
  SELECT * INTO def FROM public.pmo_stage_gate_definitions WHERE gate_key = p_gate_key AND is_active;
  IF t = 'supportive' AND p_goal_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.goals WHERE id = p_goal_id AND owner_user_id = actor) THEN
    RETURN 'project_manager';
  END IF;
  IF public.app_actor_is_admin('settings', 'edit')
     AND public.app_actor_region_filter('settings', 'edit') IS NULL THEN
    RETURN 'pmo';
  END IF;
  IF def.quorum_policy_id IS NOT NULL AND public.advanced_ops_enabled('approval_quorum') THEN
    SELECT * INTO pol FROM public.approval_quorum_policies WHERE id = def.quorum_policy_id AND is_active;
    IF FOUND AND actor = ANY (pol.eligible_user_ids) THEN
      RETURN CASE t WHEN 'supportive' THEN 'project_manager'
                    WHEN 'strategic' THEN 'portfolio_board' ELSE 'pmo' END;
    END IF;
  END IF;
  RETURN 'viewer';
END $$;

-- can_approve for one gate decision, through the ONE door of #3865
-- (pmo_can_approve: routing by live type + financial delegation band).
-- Routing is judged on the derived actor role; the delegation band is judged
-- on the claimed delegation_role when one is named, and a claim above the
-- role the caller actually holds is refused outright (no spoofing a higher
-- band). While #3865 is unmerged the door is absent and this reports
-- basis='unavailable_until_3865' with can_approve NULL — never invented.
CREATE OR REPLACE FUNCTION public.pmo_gate_can_approve(
  p_gate_key text, p_goal_id uuid DEFAULT NULL, p_amount numeric DEFAULT NULL,
  p_currency text DEFAULT NULL, p_claimed_role text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE derived text := public.pmo_gate_actor_role(p_gate_key, p_goal_id);
  rank_of jsonb := '{"viewer":0,"project_manager":1,"programme_manager":2,"pmo":3,"portfolio_board":4,"system_admin":99}'::jsonb;
  claimed text := nullif(btrim(coalesce(p_claimed_role, '')), '');
  band_role text; routing jsonb; deleg jsonb; can boolean; reason text;
  def public.pmo_stage_gate_definitions%ROWTYPE; mode text := 'role';
BEGIN
  IF claimed IS NOT NULL AND NOT (rank_of ? claimed) THEN
    RETURN jsonb_build_object('basis', 'live', 'actor_role', derived, 'claimed_role', claimed,
      'can_approve', false, 'reason_code', 'unknown_role', 'type', public.pmo_type());
  END IF;
  IF claimed IS NOT NULL AND (rank_of ->> claimed)::int > (rank_of ->> derived)::int THEN
    RETURN jsonb_build_object('basis', 'live', 'actor_role', derived, 'claimed_role', claimed,
      'can_approve', false, 'reason_code', 'delegation_role_above_actor',
      'required_role', derived, 'type', public.pmo_type());
  END IF;
  IF to_regprocedure('public.pmo_can_approve(text,numeric,text)') IS NULL THEN
    RETURN jsonb_build_object('basis', 'unavailable_until_3865', 'actor_role', derived,
      'claimed_role', claimed, 'can_approve', NULL, 'type', public.pmo_type());
  END IF;
  SELECT * INTO def FROM public.pmo_stage_gate_definitions WHERE gate_key = p_gate_key AND is_active;
  IF def.quorum_policy_id IS NOT NULL AND public.advanced_ops_enabled('approval_quorum')
     AND EXISTS (SELECT 1 FROM public.approval_quorum_policies
                 WHERE id = def.quorum_policy_id AND is_active) THEN
    mode := 'quorum';
  END IF;
  EXECUTE 'SELECT public.pmo_can_approve($1, NULL, NULL)' INTO routing USING derived;
  band_role := coalesce(claimed, CASE WHEN derived = 'system_admin' THEN 'portfolio_board' ELSE derived END);
  IF p_amount IS NULL THEN
    deleg := jsonb_build_object('enforced', false, 'allowed', true, 'reason_code', 'no_amount');
  ELSE
    EXECUTE 'SELECT public.pmo_delegation_check($1, $2, $3)' INTO deleg
      USING band_role, p_amount, p_currency;
  END IF;
  -- In quorum mode the collective approval (judged by the quorum evaluation in
  -- the decide door) satisfies routing; one voter's own role does not block it.
  can := (mode = 'quorum' OR coalesce((routing ->> 'can_approve')::boolean, false))
     AND coalesce((deleg ->> 'allowed')::boolean, false);
  reason := CASE WHEN mode <> 'quorum' AND NOT coalesce((routing ->> 'can_approve')::boolean, false)
                   THEN coalesce(routing ->> 'reason_code', 'routing')
                 WHEN NOT coalesce((deleg ->> 'allowed')::boolean, false)
                   THEN coalesce(deleg ->> 'reason_code', 'delegation')
                 ELSE 'ok' END;
  RETURN routing || jsonb_build_object('basis', 'live', 'mode', mode, 'actor_role', derived,
    'claimed_role', claimed, 'band_role', band_role, 'can_approve', can,
    'delegation', deleg, 'reason_code', reason,
    'required_role', CASE WHEN (deleg ->> 'required_role') IS NOT NULL
                            AND coalesce((rank_of ->> (deleg ->> 'required_role'))::int, 0)
                              > coalesce((rank_of ->> (routing ->> 'required_role'))::int, 0)
                          THEN deleg ->> 'required_role' ELSE routing ->> 'required_role' END);
END $$;

-- Who may decide a gate, under the live PMO type. System Admins always decide. A gate with an
-- attached quorum policy is decided by its voters while the approval_quorum area is on. Under
-- Strategic the portfolio gates stay with System Admins. Under Supportive the owner of the linked
-- goal decides. Otherwise a settings admin (all regions) decides.
CREATE OR REPLACE FUNCTION public.pmo_gate_can_decide(p_gate_key text, p_subject_kind text, p_subject_id uuid, p_goal_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
  def public.pmo_stage_gate_definitions%ROWTYPE;
  pol public.approval_quorum_policies%ROWTYPE;
  t text := public.pmo_type();
BEGIN
  IF actor IS NULL THEN RETURN false; END IF;
  SELECT * INTO def FROM public.pmo_stage_gate_definitions WHERE gate_key = p_gate_key AND is_active;
  IF NOT FOUND THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF def.quorum_policy_id IS NOT NULL AND public.advanced_ops_enabled('approval_quorum') THEN
    SELECT * INTO pol FROM public.approval_quorum_policies WHERE id = def.quorum_policy_id AND is_active;
    IF FOUND THEN RETURN actor = ANY (pol.eligible_user_ids); END IF;
  END IF;
  -- Strategic routes every gate to the portfolio board: a settings admin (pmo)
  -- does not decide; only a System Admin fallback or an attached quorum does.
  IF t = 'strategic' THEN RETURN false; END IF;
  IF t = 'supportive' AND p_goal_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.goals WHERE id = p_goal_id AND owner_user_id = actor) THEN RETURN true; END IF;
  END IF;
  RETURN public.app_actor_is_admin('settings', 'edit')
    AND public.app_actor_region_filter('settings', 'edit') IS NULL;
END $$;

-- The decision rights for one gate, in words, with the quorum policy and its voters when one is
-- attached, and whether the caller may decide.
CREATE OR REPLACE FUNCTION public.pmo_gate_deciders(p_gate_key text, p_subject_kind text, p_subject_id uuid, p_goal_id uuid DEFAULT NULL, p_amount numeric DEFAULT NULL, p_currency text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE def public.pmo_stage_gate_definitions%ROWTYPE;
  pol public.approval_quorum_policies%ROWTYPE;
  t text := public.pmo_type(); mode text := 'role';
  rule_en text; rule_ar text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO def FROM public.pmo_stage_gate_definitions WHERE gate_key = p_gate_key AND is_active;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such gate.')); END IF;
  IF def.quorum_policy_id IS NOT NULL AND public.advanced_ops_enabled('approval_quorum') THEN
    SELECT * INTO pol FROM public.approval_quorum_policies WHERE id = def.quorum_policy_id AND is_active;
    IF FOUND THEN
      mode := 'quorum';
      rule_en := 'The voters of quorum policy ' || pol.name_en || ' decide this gate.';
      rule_ar := 'يصوّت الناخبون في سياسة النصاب ' || pol.name_ar || ' على هذه البوابة.';
    END IF;
  END IF;
  IF mode = 'role' THEN
    IF t = 'strategic' THEN
      rule_en := 'The portfolio board decides under Strategic (a System Admin is the fallback).';
      rule_ar := 'يقرر مجلس المحفظة في النوع الاستراتيجي، ومدير النظام هو البديل.';
    ELSIF t = 'supportive' AND p_goal_id IS NOT NULL THEN
      rule_en := 'The owner of the linked goal decides, or a settings admin. Exit evidence is guidance under Supportive.';
      rule_ar := 'يقرر مالك الهدف المرتبط، أو مدير الإعدادات. أدلة الخروج إرشادية في النوع الداعم.';
    ELSIF t = 'directive' THEN
      rule_en := 'A settings admin decides and manages directly: a passed gate may be held or recycled to reopen it.';
      rule_ar := 'يقرر مدير الإعدادات ويدير مباشرة: يمكن تعليق بوابة مجتازة أو إعادتها لفتحها من جديد.';
    ELSIF t = 'controlling' THEN
      rule_en := 'A settings admin approves. Compliance evidence is mandatory and a passed gate is locked.';
      rule_ar := 'يعتمد مدير الإعدادات. أدلة الامتثال إلزامية والبوابة المجتازة مقفلة.';
    ELSE
      rule_en := 'A settings admin decides.';
      rule_ar := 'يقرر مدير الإعدادات.';
    END IF;
  END IF;
  RETURN jsonb_build_object('gate_key', p_gate_key, 'subject_kind', p_subject_kind,
    'subject_id', p_subject_id, 'goal_id', p_goal_id, 'type', t, 'mode', mode,
    'quorum_policy_id', def.quorum_policy_id,
    'quorum_subject_id', public.pmo_gate_quorum_subject(p_gate_key, p_subject_kind, p_subject_id),
    'rule_en', rule_en, 'rule_ar', rule_ar,
    'can_decide', public.pmo_gate_can_decide(p_gate_key, p_subject_kind, p_subject_id, p_goal_id),
    'can_approve', public.pmo_gate_can_approve(p_gate_key, p_goal_id, p_amount, p_currency, NULL))
    || CASE WHEN mode = 'quorum'
      THEN jsonb_build_object('eligible_user_ids', to_jsonb(pol.eligible_user_ids))
      ELSE '{}'::jsonb END;
END $$;

-- The gate decision door. A decision is documented (note of 3+ characters, the gate's entry evidence
-- on every decision and its exit evidence for a go), append-only, and checked in this order: a signed-in
-- actor, an active gate, the subject exists (a site must exist; a project is recorded by reference —
-- its identity comes from the PMO-01 portfolio structure), the linked goal exists, the subject is not
-- killed or complete, a passed gate is not decided again, a go needs every earlier gate passed, the
-- caller holds the decision right for the live type (Supportive: exit evidence is guidance;
-- Controlling: a passed gate is locked; Directive: a passed gate may be held or recycled to reopen
-- it), and a gate with an attached quorum policy needs
-- the quorum approved for a go and rejected for a kill (votes through approval_quorum_vote,
-- subject_type and area pmo_stage_gate). One active policy per area governs: the evaluation reads the
-- branch of the attached policy out of all active policies of the area.
CREATE OR REPLACE FUNCTION public.pmo_stage_gate_decide(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
  k text := btrim(coalesce(p_body ->> 'gate_key', ''));
  sk text := coalesce(p_body ->> 'subject_kind', '');
  sid uuid := nullif(p_body ->> 'subject_id', '')::uuid;
  dec text := coalesce(p_body ->> 'decision', '');
  gid uuid := nullif(p_body ->> 'goal_id', '')::uuid;
  note text := btrim(coalesce(p_body ->> 'note', ''));
  ev jsonb := coalesce(p_body -> 'evidence', '{}'::jsonb);
  def public.pmo_stage_gate_definitions%ROWTYPE;
  pol public.approval_quorum_policies%ROWTYPE;
  t text := public.pmo_type();
  round int; missing text[]; qeval jsonb; branch jsonb; recipients uuid[]; canapp jsonb;
  amt numeric := coalesce(nullif(p_body ->> 'amount', '')::numeric, nullif(ev ->> 'amount', '')::numeric);
  cur text := coalesce(nullif(p_body ->> 'currency', ''), nullif(ev ->> 'currency', ''));
  claimed text := coalesce(nullif(p_body ->> 'delegation_role', ''), nullif(ev ->> 'delegation_role', ''));
  r public.pmo_stage_gate_decisions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF k = '' THEN RAISE EXCEPTION 'gate_key is required' USING ERRCODE = 'check_violation'; END IF;
  IF sk NOT IN ('project', 'site') THEN
    RAISE EXCEPTION 'subject_kind must be project or site' USING ERRCODE = 'check_violation'; END IF;
  IF sid IS NULL THEN RAISE EXCEPTION 'subject_id is required' USING ERRCODE = 'check_violation'; END IF;
  IF dec NOT IN ('go', 'kill', 'hold', 'recycle') THEN
    RAISE EXCEPTION 'decision must be go, kill, hold or recycle' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(note) < 3 THEN
    RAISE EXCEPTION 'note must be at least 3 characters' USING ERRCODE = 'check_violation'; END IF;
  IF jsonb_typeof(ev) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'evidence must be an object' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO def FROM public.pmo_stage_gate_definitions WHERE gate_key = k;
  IF NOT FOUND THEN RAISE EXCEPTION 'gate not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT def.is_active THEN RAISE EXCEPTION 'gate is not active' USING ERRCODE = 'check_violation'; END IF;
  IF sk = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = sid) THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'no_data_found'; END IF;
  IF gid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.goals WHERE id = gid) THEN
    RAISE EXCEPTION 'goal not found' USING ERRCODE = 'no_data_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions g WHERE g.is_active AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = sk AND d.subject_id = sid
     ORDER BY d.round DESC LIMIT 1) = 'kill') THEN
    RAISE EXCEPTION 'subject is killed' USING ERRCODE = 'check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions g WHERE g.is_active AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = sk AND d.subject_id = sid
     ORDER BY d.round DESC LIMIT 1) IS DISTINCT FROM 'go') THEN
    RAISE EXCEPTION 'subject is complete' USING ERRCODE = 'check_violation'; END IF;
  -- A passed gate is locked, except under Directive, where the PMO manages directly and may hold
  -- or recycle it to reopen it (a fresh go or a kill still needs the reopening decision first).
  IF (SELECT d.decision FROM public.pmo_stage_gate_decisions d
      WHERE d.gate_key = k AND d.subject_kind = sk AND d.subject_id = sid
      ORDER BY d.round DESC LIMIT 1) = 'go'
     AND (t IS DISTINCT FROM 'directive' OR dec NOT IN ('hold', 'recycle')) THEN
    RAISE EXCEPTION 'gate already passed' USING ERRCODE = 'check_violation'; END IF;
  IF dec = 'go' AND EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions g WHERE g.is_active
    AND g.sequence < def.sequence AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = sk AND d.subject_id = sid
     ORDER BY d.round DESC LIMIT 1) IS DISTINCT FROM 'go') THEN
    RAISE EXCEPTION 'an earlier gate has not passed' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.pmo_gate_can_decide(k, sk, sid, gid) THEN
    PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT coalesce(array_agg(e ->> 'key' ORDER BY e ->> 'key'), '{}') INTO missing
    FROM jsonb_array_elements(def.entry_evidence) e
    WHERE NOT (ev ? (e ->> 'key')) OR (ev ->> (e ->> 'key')) IS NULL OR btrim(ev ->> (e ->> 'key')) = '';
  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'missing entry evidence: %', array_to_string(missing, ', ') USING ERRCODE = 'check_violation'; END IF;
  -- Compliance is mandatory in every type except Supportive, where exit evidence is guidance.
  IF dec = 'go' AND t IS DISTINCT FROM 'supportive' THEN
    SELECT coalesce(array_agg(e ->> 'key' ORDER BY e ->> 'key'), '{}') INTO missing
      FROM jsonb_array_elements(def.exit_evidence) e
      WHERE NOT (ev ? (e ->> 'key')) OR (ev ->> (e ->> 'key')) IS NULL OR btrim(ev ->> (e ->> 'key')) = '';
    IF array_length(missing, 1) > 0 THEN
      RAISE EXCEPTION 'missing exit evidence: %', array_to_string(missing, ', ') USING ERRCODE = 'check_violation'; END IF;
  END IF;
  -- P5 + can_approve: routing by live type and the delegation band, through
  -- pmo_gate_can_approve (the #3865 door). A claimed delegation_role above the
  -- caller's derived role is refused even while limits are OFF; the band
  -- itself is enforced only while the governance limits are ON (OFF default).
  canapp := public.pmo_gate_can_approve(k, gid, amt, cur, claimed);
  IF dec = 'go' AND canapp ->> 'basis' = 'live'
     AND NOT coalesce((canapp ->> 'can_approve')::boolean, false)
     AND (canapp ->> 'reason_code' IN ('delegation_role_above_actor', 'unknown_role', 'routing')
          OR coalesce((canapp -> 'delegation' ->> 'enforced')::boolean, false)) THEN
    RAISE EXCEPTION 'can_approve: % requires %', canapp ->> 'reason_code', canapp ->> 'required_role'
      USING ERRCODE = 'check_violation';
  END IF;
  IF dec = 'go' AND to_regprocedure('public.pmo_delegation_check(text,numeric,text)') IS NOT NULL THEN
    DECLARE chk jsonb; m text; dev numeric;
    BEGIN
      FOREACH m IN ARRAY ARRAY['cost_pct','schedule_days','scope_pct','benefit_pct'] LOOP
        dev := (ev ->> (CASE m WHEN 'cost_pct' THEN 'cost_deviation_pct' WHEN 'schedule_days' THEN 'schedule_deviation_days'
                               WHEN 'scope_pct' THEN 'scope_deviation_pct' ELSE 'benefit_deviation_pct' END))::numeric;
        IF dev IS NOT NULL THEN
          EXECUTE 'SELECT public.pmo_tolerance_check($1, $2)' INTO chk USING m, dev;
          IF coalesce((chk ->> 'enforced')::boolean, false) AND NOT coalesce((chk ->> 'within')::boolean, false) THEN
            RAISE EXCEPTION 'tolerance exception: % deviation % exceeds %; escalate to %', m, dev, chk ->> 'limit', chk ->> 'escalate_to'
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;
      END LOOP;
      IF (ev ->> 'risk_exposure') IS NOT NULL AND to_regprocedure('public.pmo_risk_check(numeric,numeric)') IS NOT NULL THEN
        EXECUTE 'SELECT public.pmo_risk_check($1, $2)' INTO chk
          USING (ev ->> 'risk_exposure')::numeric, (ev ->> 'reserve_pct')::numeric;
        IF coalesce((chk ->> 'enforced')::boolean, false) AND NOT coalesce((chk ->> 'allowed')::boolean, false) THEN
          RAISE EXCEPTION 'risk appetite: exposure above appetite or reserve below the required %', chk ->> 'reserve_pct'
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END;
  END IF;
  SELECT coalesce(max(d.round), 0) + 1 INTO round FROM public.pmo_stage_gate_decisions d
    WHERE d.gate_key = k AND d.subject_kind = sk AND d.subject_id = sid;
  IF def.quorum_policy_id IS NOT NULL AND public.advanced_ops_enabled('approval_quorum') THEN
    SELECT * INTO pol FROM public.approval_quorum_policies WHERE id = def.quorum_policy_id;
    qeval := public.approval_quorum_evaluate(jsonb_build_object('area', 'pmo_stage_gate',
      'subject_type', 'pmo_stage_gate',
      'subject_id', public.pmo_gate_quorum_subject(k, sk, sid)::text, 'round', round));
    SELECT e INTO branch FROM jsonb_array_elements(qeval -> 'branches') e
      WHERE e ->> 'policy_id' = def.quorum_policy_id::text;
    IF branch IS NULL THEN
      RAISE EXCEPTION 'no active quorum policy for this gate' USING ERRCODE = 'check_violation'; END IF;
    IF dec = 'go' AND branch ->> 'state' <> 'approved' THEN
      RAISE EXCEPTION 'quorum has not approved this gate' USING ERRCODE = 'check_violation'; END IF;
    IF dec = 'kill' AND branch ->> 'state' <> 'rejected' THEN
      RAISE EXCEPTION 'quorum has not rejected this gate' USING ERRCODE = 'check_violation'; END IF;
  END IF;
  INSERT INTO public.pmo_stage_gate_decisions
    (gate_key, subject_kind, subject_id, round, decision, goal_id, decided_by, note, evidence, quorum_evaluation)
  VALUES (k, sk, sid, round, dec, gid, actor, note, ev, qeval) RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_stage_gate_decide', 'stage_gate_decision', r.id::text, NULL,
    jsonb_build_object('gate_key', k, 'decision', dec, 'subject_kind', sk, 'subject_id', sid,
      'round', round, 'goal_id', gid, 'type', t, 'amount', amt, 'currency', cur,
      'can_approve', canapp, 'quorum_state', branch ->> 'state'), note);
  -- The decision reaches the authorized people through the one notification engine (4919), with
  -- title dedupe: the System Admins, the linked goal owner and the attached quorum voters, except
  -- the decider. Personal preferences and mandatory-kind rules stay with the notification gate.
  SELECT coalesce(array_agg(DISTINCT u), '{}'::uuid[]) INTO recipients FROM (
    SELECT public.notify_admin_ids() AS u
    UNION SELECT owner_user_id FROM public.goals WHERE id = gid
    UNION SELECT unnest(coalesce(pol.eligible_user_ids, '{}'::uuid[]))
  ) s WHERE u IS NOT NULL AND u <> actor;
  IF cardinality(recipients) > 0 THEN
    PERFORM public.notify_emit(recipients, 'pmo_stage_gate_decided',
      'Stage gate ' || def.name_en || ': ' || dec || ' (round ' || round || ', ' || sk || ' ' || sid::text || ')',
      note, '/settings/workflow/advanced-ops', NULL, NULL, 'pmo_stage_gate', 'title', NULL);
  END IF;
  -- P4 emitter: one canonical occurrence into the orchestration intake (guarded, OFF = no-op).
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'gate_decided',
        jsonb_build_object('occurrence_key', 'gate-decision:' || r.id::text, 'decision_id', r.id::text,
          'gate_key', k, 'decision', dec, 'subject_kind', sk, 'subject_id', sid::text,
          'project_id', CASE WHEN sk = 'project' THEN sid::text END,
          'goal_id', gid, 'label', def.name_en),
        'gate-decision:' || r.id::text;
  END IF;
  RETURN jsonb_build_object('decision', public.pmo_stage_gate_decision_json(r),
    'state', public.pmo_stage_gate_state(sk, sid), 'quorum_evaluation', qeval,
    'can_approve', canapp);
END $$;

-- The gate state of a project or a site: the live type, the status (in_flight, held, killed or
-- complete), the current gate (the first gate without a go), every gate with its latest decision and
-- next round, the decisions, the linked goals with their health, and the maturity.
CREATE OR REPLACE FUNCTION public.pmo_stage_gate_state(p_subject_kind text, p_subject_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE status text; current_key text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_subject_kind NOT IN ('project', 'site') THEN
    RAISE EXCEPTION 'subject_kind must be project or site' USING ERRCODE = 'check_violation'; END IF;
  IF p_subject_id IS NULL THEN
    RAISE EXCEPTION 'subject_id is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_subject_kind = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_subject_id) THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'no_data_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions g WHERE g.is_active AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id
     ORDER BY d.round DESC LIMIT 1) = 'kill') THEN status := 'killed';
  ELSIF NOT EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions g WHERE g.is_active AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id
     ORDER BY d.round DESC LIMIT 1) IS DISTINCT FROM 'go') THEN status := 'complete';
  ELSIF EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions g WHERE g.is_active AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id
     ORDER BY d.round DESC LIMIT 1) = 'hold') THEN status := 'held';
  ELSE status := 'in_flight'; END IF;
  SELECT g.gate_key INTO current_key FROM public.pmo_stage_gate_definitions g WHERE g.is_active AND
    (SELECT d.decision FROM public.pmo_stage_gate_decisions d
     WHERE d.gate_key = g.gate_key AND d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id
     ORDER BY d.round DESC LIMIT 1) IS DISTINCT FROM 'go'
    ORDER BY g.sequence LIMIT 1;
  RETURN jsonb_build_object('subject_kind', p_subject_kind, 'subject_id', p_subject_id,
    'type', public.pmo_type(), 'status', status, 'current_gate_key', current_key,
    'gates', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'gate_key', g.gate_key, 'sequence', g.sequence, 'name_en', g.name_en, 'name_ar', g.name_ar,
      'portfolio_gate', g.portfolio_gate, 'entry_evidence', g.entry_evidence,
      'exit_evidence', g.exit_evidence, 'quorum_policy_id', g.quorum_policy_id,
      'is_active', g.is_active,
      'latest_decision', (SELECT public.pmo_stage_gate_decision_json(d)
        FROM public.pmo_stage_gate_decisions d
        WHERE d.gate_key = g.gate_key AND d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id
        ORDER BY d.round DESC LIMIT 1),
      'quorum_subject_id', public.pmo_gate_quorum_subject(g.gate_key, p_subject_kind, p_subject_id),
      'next_round', coalesce((SELECT max(d.round) FROM public.pmo_stage_gate_decisions d
        WHERE d.gate_key = g.gate_key AND d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id), 0) + 1)
      ORDER BY g.sequence), '[]'::jsonb)
      FROM public.pmo_stage_gate_definitions g WHERE g.is_active),
    'decisions', public.pmo_stage_gate_decisions_json(p_subject_kind, p_subject_id),
    'goals', (SELECT coalesce(jsonb_agg(public.goal_health(s.gid) ORDER BY s.gid), '[]'::jsonb)
      FROM (SELECT DISTINCT goal_id AS gid FROM public.pmo_stage_gate_decisions
            WHERE subject_kind = p_subject_kind AND subject_id = p_subject_id AND goal_id IS NOT NULL) s
      WHERE public.goal_can_read(s.gid)),
    'maturity', public.pmo_maturity_json(p_subject_kind, p_subject_id));
END $$;

-- The gate decisions of a project or a site, oldest first.
CREATE OR REPLACE FUNCTION public.pmo_stage_gate_decisions_json(p_subject_kind text, p_subject_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(public.pmo_stage_gate_decision_json(d) ORDER BY d.decided_at, d.created_at),
    '[]'::jsonb) INTO res
  FROM public.pmo_stage_gate_decisions d
  WHERE d.subject_kind = p_subject_kind AND d.subject_id = p_subject_id;
  RETURN res;
END $$;

-- The maturity of a project or a site against the target: the current level is the latest
-- assessment; the target is the pmo.maturity setting.
CREATE OR REPLACE FUNCTION public.pmo_maturity_json(p_subject_kind text, p_subject_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; target int; current_level int;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_subject_kind NOT IN ('project', 'site') THEN
    RAISE EXCEPTION 'subject_kind must be project or site' USING ERRCODE = 'check_violation'; END IF;
  IF p_subject_id IS NULL THEN
    RAISE EXCEPTION 'subject_id is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_subject_kind = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_subject_id) THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'no_data_found'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.maturity';
  target := coalesce(nullif((s.value ->> 'target_level'), '')::int, 3);
  IF target < 1 OR target > 5 THEN target := 3; END IF;
  SELECT a.level INTO current_level FROM public.pmo_maturity_assessments a
    WHERE a.subject_kind = p_subject_kind AND a.subject_id = p_subject_id
    ORDER BY a.assessed_at DESC, a.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('subject_kind', p_subject_kind, 'subject_id', p_subject_id,
    'current_level', current_level, 'target_level', target,
    'levels', public.pmo_maturity_levels_json(),
    'assessments', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'level', a.level, 'assessed_by', a.assessed_by, 'assessed_by_name', u.display_name,
      'assessed_at', a.assessed_at, 'note', a.note, 'evidence', a.evidence, 'created_at', a.created_at)
      ORDER BY a.assessed_at), '[]'::jsonb)
      FROM public.pmo_maturity_assessments a LEFT JOIN public.users u ON u.id = a.assessed_by
      WHERE a.subject_kind = p_subject_kind AND a.subject_id = p_subject_id));
END $$;

-- Guarded write: assess the maturity of a project or a site (settings edit, audited).
CREATE OR REPLACE FUNCTION public.pmo_maturity_assess(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sk text := coalesce(p_body ->> 'subject_kind', '');
  sid uuid := nullif(p_body ->> 'subject_id', '')::uuid;
  lvl int := (p_body ->> 'level')::int;
  note text := btrim(coalesce(p_body ->> 'note', ''));
  ev jsonb := coalesce(p_body -> 'evidence', '{}'::jsonb);
  r public.pmo_maturity_assessments%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF sk NOT IN ('project', 'site') THEN
    RAISE EXCEPTION 'subject_kind must be project or site' USING ERRCODE = 'check_violation'; END IF;
  IF sid IS NULL THEN RAISE EXCEPTION 'subject_id is required' USING ERRCODE = 'check_violation'; END IF;
  IF sk = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = sid) THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'no_data_found'; END IF;
  IF lvl IS NULL OR lvl < 1 OR lvl > 5 THEN
    RAISE EXCEPTION 'level must be between 1 and 5' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(note) < 3 THEN
    RAISE EXCEPTION 'note must be at least 3 characters' USING ERRCODE = 'check_violation'; END IF;
  IF jsonb_typeof(ev) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'evidence must be an object' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.pmo_maturity_assessments
    (subject_kind, subject_id, level, assessed_by, note, evidence)
  VALUES (sk, sid, lvl, public.app_actor(), note, ev) RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_maturity_assess', 'maturity_assessment', r.id::text, NULL,
    jsonb_build_object('subject_kind', sk, 'subject_id', sid, 'level', lvl), note);
  RETURN public.pmo_maturity_json(sk, sid);
END $$;

-- Grants (reserved auth/RLS gate: flag in the PR, do not merge here) --------
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_type()', 'pmo_gate_quorum_subject(text,text,uuid)', 'pmo_stage_gates_touch()',
    'pmo_stage_gate_decisions_immutable()', 'pmo_stage_gate_decision_json(pmo_stage_gate_decisions)',
    'pmo_stage_gate_definitions_json()', 'pmo_maturity_levels_json()',
    'pmo_settings_json()', 'admin_save_pmo_settings(jsonb,text,integer)', 'admin_set_pmo_maturity(integer,text,integer)',
    'pmo_stage_gate_definition_save(jsonb)', 'pmo_gate_can_decide(text,text,uuid,uuid)',
    'pmo_gate_actor_role(text,uuid)', 'pmo_gate_can_approve(text,uuid,numeric,text,text)',
    'pmo_gate_deciders(text,text,uuid,uuid,numeric,text)', 'pmo_stage_gate_decide(jsonb)',
    'pmo_stage_gate_state(text,uuid)', 'pmo_stage_gate_decisions_json(text,uuid)',
    'pmo_maturity_json(text,uuid)', 'pmo_maturity_assess(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_type(), pmo_gate_quorum_subject(text, text, uuid), pmo_settings_json(),
      admin_save_pmo_settings(jsonb, text, integer),
      admin_set_pmo_maturity(integer, text, integer), pmo_stage_gate_definition_save(jsonb),
      pmo_stage_gate_definitions_json(), pmo_maturity_levels_json(),
      pmo_stage_gate_decision_json(pmo_stage_gate_decisions),
      pmo_gate_can_decide(text, text, uuid, uuid), pmo_gate_actor_role(text, uuid),
      pmo_gate_can_approve(text, uuid, numeric, text, text),
      pmo_gate_deciders(text, text, uuid, uuid, numeric, text),
      pmo_stage_gate_decide(jsonb), pmo_stage_gate_state(text, uuid),
      pmo_stage_gate_decisions_json(text, uuid), pmo_maturity_json(text, uuid),
      pmo_maturity_assess(jsonb) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    -- KEEP tables: SELECT + UPDATE (the SHARE lock).
    GRANT SELECT, UPDATE ON pmo_stage_gate_definitions, pmo_stage_gate_decisions,
      pmo_maturity_levels, pmo_maturity_assessments TO pmis_reset_owner;
  END IF;
END $$;

-- Data reset coverage: the four tables are governance config plus a decision audit trail, so all
-- four are 'keep'. data_reset_plan() is an accumulating function: patch the stored text in place
-- and idempotently (0361 pattern), never redefine it from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_stage_gate_definitions''' IN def) = 0 THEN
    IF position('''approval_quorum_policies''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the keep list anchor approval_quorum_policies was not found'; END IF;
    def := replace(def, '''approval_quorum_policies''',
      '''approval_quorum_policies'', ''pmo_stage_gate_definitions'', ''pmo_stage_gate_decisions'', ''pmo_maturity_levels'', ''pmo_maturity_assessments''');
    EXECUTE def;
  END IF;
END $$;
