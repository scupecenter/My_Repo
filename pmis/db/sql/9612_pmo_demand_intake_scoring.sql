-- 9612_pmo_demand_intake_scoring (PMO-02): demand intake, weighted scoring, funding decisions and funding scenarios.
-- Mirror: db/sql/9612_pmo_demand_intake_scoring.sql (kept byte-identical).
--
-- WHAT THIS ADDS. Nothing on main covers PMO demand scoring, funding or scenarios: the intake forms on main (0730) are
-- public site-triage forms, and the warehouse "demand" is stock demand, not project demand. This migration adds the
-- demand side of the PMO, all new, nothing removed or changed elsewhere:
--   1. pmo_demands: a submitted project demand (a proposal), linked to a site (the project/site structure lives in
--      sites; there is no projects table, see 9611) and to the requester. Status: submitted, scored, accepted,
--      deferred, rejected, withdrawn. The decision (accept / defer / reject) with its reason, the funding amount and
--      the decider are stored on the row; every transition is audited.
--   2. pmo_demand_scores: one row per scoring criterion per demand, with the weight in force when scored. The
--      weighted total (0 to 5) is stored on the demand. Criteria and weights are settings, not code.
--   3. pmo_funding_scenarios: named what-if funding levels. The allocation of a scenario is computed on read:
--      accepted demands are committed funding, then scored (undecided) demands are taken in total-score order until
--      the level runs out. Nothing is stored twice; a scenario never moves money.
--   4. Settings key pmo.demand: the PMO type (supportive, controlling, directive, strategic), the scoring criteria
--      with their weights (weights must add to 100), and the funding ceiling (null = no ceiling). The type is a
--      setting only: no door, no list and no decision in this migration branches on it, so every feature and every
--      setting is available under every type. CG-07: the type itself is read live from the pmo.type setting
--      (PMO-13, #3865, whose pmo_type_get() reads the same row) whenever that row exists, with no stored copy in pmo.demand
--      (the starting type is only a read-time default until then); a save that disagrees with the live type is refused, so the type has
--      one home. The row is read directly, never through pmo_type_get(): a call to a function that does not
--      exist yet fails at plan time even behind a to_regprocedure() guard, because AND does not short-circuit
--      function resolution.
-- DECISION RIGHTS. No new gate logic is built here. Scoring and deciding are System Admin doors with a reason and
-- If-Match, the requester may not decide an own demand (the 9402 role separation), and the decision records an
-- optional governance_decision_id: when the governance/quorum engine records a decision, its id is attached here
-- (decision_source 'governance_quorum'); until then decisions are direct (decision_source 'pmo_direct'). The
-- funding ceiling is enforced on the cumulative accepted funding, not per demand.
-- SHARED WITH PMO-04/PMO-06. The project/site structure is consumed (site_id references sites), and the capacity
-- data is consumed (the scenario read reports the crew count per region from capacity_plan_state()); neither is
-- rebuilt here. The scenario read below is a funding what-if, not the site-applicability engine (0052), which is
-- untouched.
-- SAFE TO REPEAT. Additive only; the settings seed is ON CONFLICT DO NOTHING.

CREATE SEQUENCE IF NOT EXISTS pmo_demand_code_seq AS integer START WITH 1;

-- The demand code sequence is read by me_pmo_demand_submit() (SECURITY DEFINER, owner pmis_definer):
-- without USAGE the submit fails with "permission denied for sequence" (403 in the API, 3 tests in
-- pmo-demand.test.ts).
GRANT USAGE, SELECT ON SEQUENCE pmo_demand_code_seq TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_demands (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,
  title            text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  description      text CHECK (description IS NULL OR char_length(description) <= 4000),
  site_id          uuid NOT NULL REFERENCES sites (id) ON UPDATE CASCADE,
  requested_by     uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  requested_amount numeric(19, 2) NOT NULL CHECK (requested_amount > 0),
  status           text NOT NULL DEFAULT 'submitted'
                   CHECK (status IN ('submitted', 'scored', 'accepted', 'deferred', 'rejected', 'withdrawn')),
  total_score      numeric(4, 2) CHECK (total_score IS NULL OR (total_score >= 0 AND total_score <= 5)),
  scored_at        timestamptz,
  decided_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_at       timestamptz,
  decision_reason  text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  decision_source  text NOT NULL DEFAULT 'pmo_direct' CHECK (decision_source IN ('pmo_direct', 'governance_quorum')),
  governance_decision_id uuid,
  funding_amount   numeric(19, 2) CHECK (funding_amount IS NULL OR funding_amount >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  row_version      integer NOT NULL DEFAULT 1,
  CONSTRAINT pmo_demands_decided_pair CHECK ((status IN ('accepted', 'deferred', 'rejected', 'withdrawn')) = (decided_at IS NOT NULL)),
  CONSTRAINT pmo_demands_funding_pair CHECK ((status = 'accepted') = (funding_amount IS NOT NULL)),
  CONSTRAINT pmo_demands_score_pair CHECK ((status IN ('scored', 'accepted', 'deferred', 'rejected', 'withdrawn')) OR total_score IS NULL),
  CONSTRAINT pmo_demands_governance_pair CHECK ((decision_source = 'governance_quorum') = (governance_decision_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pmo_demands_status ON pmo_demands (status, created_at DESC);
CREATE INDEX IF NOT EXISTS pmo_demands_site ON pmo_demands (site_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pmo_demands_requested_by ON pmo_demands (requested_by, created_at DESC);
ALTER TABLE pmo_demands ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_demands TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_demand_scores (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demand_id        uuid NOT NULL REFERENCES pmo_demands (id) ON UPDATE CASCADE ON DELETE CASCADE,
  criterion_code   text NOT NULL CHECK (criterion_code ~ '^[a-z][a-z0-9_]{1,40}$'),
  weight           integer NOT NULL CHECK (weight BETWEEN 1 AND 100),
  score            integer NOT NULL CHECK (score BETWEEN 0 AND 5),
  scored_by        uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  scored_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pmo_demand_scores_one UNIQUE (demand_id, criterion_code)
);
CREATE INDEX IF NOT EXISTS pmo_demand_scores_demand ON pmo_demand_scores (demand_id);
ALTER TABLE pmo_demand_scores ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, DELETE ON pmo_demand_scores TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_funding_scenarios (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 3 AND 120),
  funding_level    numeric(19, 2) NOT NULL CHECK (funding_level > 0),
  note             text CHECK (note IS NULL OR char_length(note) <= 1000),
  is_active        boolean NOT NULL DEFAULT true,
  created_by       uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  row_version      integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS pmo_funding_scenarios_active ON pmo_funding_scenarios (is_active, created_at DESC);
ALTER TABLE pmo_funding_scenarios ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_funding_scenarios TO pmis_definer;

-- The PMO demand settings (Settings; System Admin writes; view with admin.settings). Defaults: the type starts at
-- controlling, five criteria whose weights add to 100, and no funding ceiling (null) until one is set.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.demand', '{"scoring_criteria": [{"code": "strategic_fit", "label_en": "Strategic fit", "label_ar": "الملاءمة الاستراتيجية", "weight": 30}, {"code": "value", "label_en": "Value and benefit", "label_ar": "القيمة والمنفعة", "weight": 25}, {"code": "readiness", "label_en": "Readiness to deliver", "label_ar": "الجاهزية للتنفيذ", "weight": 20}, {"code": "risk", "label_en": "Risk (low risk scores high)", "label_ar": "المخاطر (المخاطر المنخفضة تحصل على درجة أعلى)", "weight": 15}, {"code": "cost_efficiency", "label_en": "Cost efficiency", "label_ar": "كفاءة التكلفة", "weight": 10}], "funding_ceiling": null, "version": 1}'::jsonb,
        'PMO-02 (migration 9612): demand intake, scoring and funding settings. System Admin writes. The PMO type is a setting only and gates nothing.', now())
ON CONFLICT (key) DO NOTHING;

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

-- One demand row, shaped for the API (requester and decider named, site and region carried for the capacity read).
CREATE OR REPLACE FUNCTION public.pmo_demand_row(p_id uuid)
RETURNS TABLE (id uuid, code text, title text, description text, site_id uuid, site_name text, region_id integer,
               requested_by uuid, requester_name text, requested_amount numeric, status text, total_score numeric,
               scored_at timestamptz, decided_by uuid, decider_name text, decided_at timestamptz,
               decision_reason text, decision_source text, governance_decision_id uuid, funding_amount numeric,
               created_at timestamptz, updated_at timestamptz, row_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.id, d.code, d.title, d.description, d.site_id, s.name, s.region_id,
         d.requested_by, ru.display_name, d.requested_amount, d.status, d.total_score,
         d.scored_at, d.decided_by, du.display_name, d.decided_at,
         d.decision_reason, d.decision_source, d.governance_decision_id, d.funding_amount,
         d.created_at, d.updated_at, d.row_version
    FROM public.pmo_demands d
    JOIN public.sites s ON s.id = d.site_id
    JOIN public.users ru ON ru.id = d.requested_by
    LEFT JOIN public.users du ON du.id = d.decided_by
   WHERE d.id = p_id
$$;

-- The demands, newest first. p_status: submitted, scored, accepted, deferred, rejected, withdrawn or null for all.
-- admin.settings view. The requester's own demands are served by me_pmo_demands_json().
CREATE OR REPLACE FUNCTION public.pmo_demands_json(p_status text)
RETURNS TABLE (id uuid, code text, title text, description text, site_id uuid, site_name text, region_id integer,
               requested_by uuid, requester_name text, requested_amount numeric, status text, total_score numeric,
               scored_at timestamptz, decided_by uuid, decider_name text, decided_at timestamptz,
               decision_reason text, decision_source text, governance_decision_id uuid, funding_amount numeric,
               created_at timestamptz, updated_at timestamptz, row_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo demands: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT d.id, d.code, d.title, d.description, d.site_id, s.name, s.region_id,
         d.requested_by, ru.display_name, d.requested_amount, d.status, d.total_score,
         d.scored_at, d.decided_by, du.display_name, d.decided_at,
         d.decision_reason, d.decision_source, d.governance_decision_id, d.funding_amount,
         d.created_at, d.updated_at, d.row_version
    FROM public.pmo_demands d
    JOIN public.sites s ON s.id = d.site_id
    JOIN public.users ru ON ru.id = d.requested_by
    LEFT JOIN public.users du ON du.id = d.decided_by
   WHERE p_status IS NULL OR d.status = p_status
   ORDER BY d.created_at DESC, d.id LIMIT 500;
END $$;

CREATE OR REPLACE FUNCTION public.me_pmo_demands_json()
RETURNS TABLE (id uuid, code text, title text, description text, site_id uuid, site_name text, region_id integer,
               requested_by uuid, requester_name text, requested_amount numeric, status text, total_score numeric,
               scored_at timestamptz, decided_by uuid, decider_name text, decided_at timestamptz,
               decision_reason text, decision_source text, governance_decision_id uuid, funding_amount numeric,
               created_at timestamptz, updated_at timestamptz, row_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT d.id, d.code, d.title, d.description, d.site_id, s.name, s.region_id,
         d.requested_by, ru.display_name, d.requested_amount, d.status, d.total_score,
         d.scored_at, d.decided_by, du.display_name, d.decided_at,
         d.decision_reason, d.decision_source, d.governance_decision_id, d.funding_amount,
         d.created_at, d.updated_at, d.row_version
    FROM public.pmo_demands d
    JOIN public.sites s ON s.id = d.site_id
    JOIN public.users ru ON ru.id = d.requested_by
    LEFT JOIN public.users du ON du.id = d.decided_by
   WHERE d.requested_by = uid
   ORDER BY d.created_at DESC, d.id LIMIT 200;
END $$;

-- The scores of one demand, in criteria order, with the weight in force when scored. No gate of its own, like
-- pmo_demand_row: the one caller (GET /pmo-demands/{id}) authorizes first (admin.settings view, or the
-- requester reading an own demand), so an admin gate here would refuse the requester their own scores.
CREATE OR REPLACE FUNCTION public.pmo_demand_scores_json(p_id uuid)
RETURNS TABLE (criterion_code text, label_en text, label_ar text, weight integer, score integer, scored_by uuid, scorer_name text, scored_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.demand';
  RETURN QUERY
  SELECT sc.criterion_code,
         coalesce((SELECT el ->> 'label_en' FROM jsonb_array_elements(v -> 'scoring_criteria') el WHERE el ->> 'code' = sc.criterion_code), sc.criterion_code),
         (SELECT el ->> 'label_ar' FROM jsonb_array_elements(v -> 'scoring_criteria') el WHERE el ->> 'code' = sc.criterion_code),
         sc.weight, sc.score, sc.scored_by, u.display_name, sc.scored_at
    FROM public.pmo_demand_scores sc JOIN public.users u ON u.id = sc.scored_by
   WHERE sc.demand_id = p_id
   ORDER BY sc.criterion_code;
END $$;

-- Any signed-in user submits a project demand (a proposal) for a site. The code is PMO-D-0001 and up.
CREATE OR REPLACE FUNCTION public.me_pmo_demand_submit(p_title text, p_description text, p_site_id uuid, p_requested_amount numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); u public.users%ROWTYPE; title text; descr text; rid uuid; code text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.users WHERE id = uid;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass OR u.status <> 'active' THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  title := nullif(btrim(coalesce(p_title, '')), '');
  IF title IS NULL OR char_length(title) < 3 OR char_length(title) > 200 OR title ~ '[<>]' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/title', 'code', 'invalid', 'message', 'A title of 3 to 200 characters of plain text.'))));
  END IF;
  descr := nullif(btrim(coalesce(p_description, '')), '');
  IF descr IS NOT NULL AND (char_length(descr) > 4000 OR descr ~ '[<>]') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/description', 'code', 'invalid', 'message', 'At most 4000 characters of plain text.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'unknown', 'message', 'No site with this id.'))));
  END IF;
  IF p_requested_amount IS NULL OR p_requested_amount <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/requested_amount', 'code', 'out_of_range', 'message', 'The requested amount is more than 0.'))));
  END IF;
  code := 'PMO-D-' || lpad(nextval('public.pmo_demand_code_seq')::text, 4, '0');
  INSERT INTO public.pmo_demands (code, title, description, site_id, requested_by, requested_amount)
  VALUES (code, title, descr, p_site_id, uid, p_requested_amount) RETURNING id INTO rid;
  PERFORM public.log_audit_write('pmo_demand_submitted', 'pmo_demand', rid::text, NULL,
    jsonb_build_object('code', code, 'title', title, 'site_id', p_site_id, 'requested_amount', p_requested_amount), NULL);
  RETURN rid;
END $$;

-- Scores a demand (System Admin only): one score of 0 to 5 per criterion in force, all of them. The weighted total
-- (weights add to 100) is stored on the demand; a demand moves submitted -> scored, and a scored demand may be
-- re-scored while it is still undecided. Reason, If-Match, audited.
CREATE OR REPLACE FUNCTION public.pmo_demand_score(p_id uuid, p_scores jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.pmo_demands%ROWTYPE; v jsonb; crit jsonb;
  codes text[] := '{}'; seen text[] := '{}'; total numeric := 0; c jsonb; s jsonb; w int; n int;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'pmo demand scoring: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT st.value INTO v FROM public.settings st WHERE st.key = 'pmo.demand';
  crit := coalesce(v -> 'scoring_criteria', '[]'::jsonb);
  FOR c IN SELECT jsonb_array_elements(crit) LOOP codes := codes || (c ->> 'code'); END LOOP;
  IF p_scores IS NULL OR jsonb_typeof(p_scores) <> 'array' OR jsonb_array_length(p_scores) <> coalesce(array_length(codes, 1), 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scores', 'code', 'invalid', 'message', 'One score per criterion in force.'))));
  END IF;
  FOR s IN SELECT jsonb_array_elements(p_scores) LOOP
    IF (s ->> 'criterion_code') IS NULL OR NOT ((s ->> 'criterion_code') = ANY (codes)) OR (s ->> 'criterion_code') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scores/criterion_code', 'code', 'invalid', 'message', 'Each score names one criterion in force, once.'))));
    END IF;
    seen := seen || (s ->> 'criterion_code');
    IF (s ->> 'score') IS NULL OR (s ->> 'score')::int < 0 OR (s ->> 'score')::int > 5 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/scores/score', 'code', 'out_of_range', 'message', 'Each score is 0 to 5.'))));
    END IF;
    SELECT (el ->> 'weight')::int INTO w FROM jsonb_array_elements(crit) el WHERE el ->> 'code' = (s ->> 'criterion_code');
    total := total + (s ->> 'score')::int * w;
  END LOOP;
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The demand does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> d.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF d.status NOT IN ('submitted', 'scored') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted or scored demand can be scored.'));
  END IF;
  DELETE FROM public.pmo_demand_scores WHERE demand_id = p_id;
  FOR s IN SELECT jsonb_array_elements(p_scores) LOOP
    SELECT (el ->> 'weight')::int INTO w FROM jsonb_array_elements(crit) el WHERE el ->> 'code' = (s ->> 'criterion_code');
    INSERT INTO public.pmo_demand_scores (demand_id, criterion_code, weight, score, scored_by) VALUES (p_id, s ->> 'criterion_code', w, (s ->> 'score')::int, a);
  END LOOP;
  total := round(total / 100.0, 2);
  UPDATE public.pmo_demands SET total_score = total, scored_at = now(), status = 'scored',
    updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_demand_scored', 'pmo_demand', p_id::text,
    jsonb_build_object('status', d.status, 'total_score', d.total_score),
    jsonb_build_object('status', 'scored', 'total_score', total), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'scored', 'total_score', total, 'row_version', d.row_version + 1);
END $$;

-- Decides a demand (System Admin only; the requester may not decide an own demand): accept, defer or reject, with a
-- reason. Accept needs a score and a funding amount; the amount may not exceed the requested amount, and the
-- cumulative accepted funding may not exceed the funding ceiling when one is set. Defer and reject carry no funding.
-- p_governance_decision_id attaches a decision of the governance/quorum engine when one exists; without it the
-- decision is direct. Reason, If-Match, audited, and the requester is notified.
CREATE OR REPLACE FUNCTION public.pmo_demand_decide(p_id uuid, p_decision text, p_funding_amount numeric, p_reason text, p_version integer, p_governance_decision_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.pmo_demands%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), '');
  ns text; ceiling numeric; committed numeric; src text;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'pmo demand decision: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('accept', 'defer', 'reject') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/decision', 'code', 'invalid', 'message', 'accept, defer or reject.'))));
  END IF;
  IF why IS NULL OR char_length(why) < 3 OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The demand does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> d.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF d.status NOT IN ('submitted', 'scored') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted or scored demand can be decided.'));
  END IF;
  IF d.requested_by = a THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not decide an own demand.'));
  END IF;
  ns := CASE WHEN p_decision = 'accept' THEN 'accepted' WHEN p_decision = 'defer' THEN 'deferred' ELSE 'rejected' END;
  IF p_decision = 'accept' THEN
    IF d.status <> 'scored' OR d.total_score IS NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a scored demand can be accepted.'));
    END IF;
    IF p_funding_amount IS NULL OR p_funding_amount < 0 OR p_funding_amount > d.requested_amount THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_amount', 'code', 'out_of_range', 'message', 'Funding is 0 up to the requested amount.'))));
    END IF;
    ceiling := (SELECT (s.value ->> 'funding_ceiling')::numeric FROM public.settings s WHERE s.key = 'pmo.demand');
    IF ceiling IS NOT NULL THEN
      SELECT coalesce(sum(funding_amount), 0) INTO committed FROM public.pmo_demands WHERE status = 'accepted' AND id <> p_id;
      IF committed + p_funding_amount > ceiling THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_amount', 'code', 'invalid', 'message', 'The funding ceiling would be exceeded.'))));
      END IF;
    END IF;
  ELSE
    IF p_funding_amount IS NOT NULL AND p_funding_amount <> 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_amount', 'code', 'invalid', 'message', 'A deferred or rejected demand carries no funding.'))));
    END IF;
    p_funding_amount := NULL;
  END IF;
  src := CASE WHEN p_governance_decision_id IS NULL THEN 'pmo_direct' ELSE 'governance_quorum' END;
  UPDATE public.pmo_demands SET status = ns, decided_by = a, decided_at = now(), decision_reason = why,
    decision_source = src, governance_decision_id = p_governance_decision_id,
    funding_amount = CASE WHEN p_decision = 'accept' THEN p_funding_amount ELSE NULL END,
    updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.notify_emit(ARRAY[d.requested_by], 'assignment_request', left('Demand ' || d.code || ' ' || ns, 200),
    left('Your demand "' || d.title || '" was ' || ns || E'.\n' || why, 2000), '/pmo-demands');
  PERFORM public.log_audit_write('pmo_demand_decided', 'pmo_demand', p_id::text,
    jsonb_build_object('status', d.status),
    jsonb_build_object('status', ns, 'decision_source', src, 'governance_decision_id', p_governance_decision_id, 'funding_amount', p_funding_amount), why);
  RETURN jsonb_build_object('id', p_id, 'status', ns, 'row_version', d.row_version + 1);
END $$;

-- The requester withdraws an own demand that is still submitted or scored.
CREATE OR REPLACE FUNCTION public.me_pmo_demand_withdraw(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); d public.pmo_demands%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The demand does not exist.')); END IF;
  IF d.requested_by <> uid THEN RAISE EXCEPTION 'only the requester withdraws' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.status NOT IN ('submitted', 'scored') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a submitted or scored demand can be withdrawn.'));
  END IF;
  UPDATE public.pmo_demands SET status = 'withdrawn', decided_by = uid, decided_at = now(),
    decision_reason = nullif(btrim(coalesce(p_reason, '')), ''), updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_demand_withdrawn', 'pmo_demand', p_id::text,
    jsonb_build_object('status', d.status), jsonb_build_object('status', 'withdrawn'), nullif(btrim(coalesce(p_reason, '')), ''));
END $$;

-- The funding scenarios (admin.settings view), newest first.
CREATE OR REPLACE FUNCTION public.pmo_funding_scenarios_json()
RETURNS TABLE (id uuid, name text, funding_level numeric, note text, is_active boolean, created_by uuid, creator_name text, created_at timestamptz, updated_at timestamptz, row_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo funding scenarios: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT sc.id, sc.name, sc.funding_level, sc.note, sc.is_active, sc.created_by, u.display_name, sc.created_at, sc.updated_at, sc.row_version
    FROM public.pmo_funding_scenarios sc JOIN public.users u ON u.id = sc.created_by
   ORDER BY sc.created_at DESC, sc.id;
END $$;

-- Creates or updates a funding scenario (System Admin only; the name is unique). Reason, If-Match, audited.
CREATE OR REPLACE FUNCTION public.admin_save_pmo_funding_scenario(p_id uuid, p_name text, p_funding_level numeric, p_note text, p_is_active boolean, p_reason text, p_version integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); sc public.pmo_funding_scenarios%ROWTYPE; v_name text; v_note text; rid uuid;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'pmo funding scenarios: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  v_name := nullif(btrim(coalesce(p_name, '')), '');
  IF v_name IS NULL OR char_length(v_name) < 3 OR char_length(v_name) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A name of 3 to 120 characters.'))));
  END IF;
  IF p_funding_level IS NULL OR p_funding_level <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_level', 'code', 'out_of_range', 'message', 'The funding level is more than 0.'))));
  END IF;
  IF p_id IS NULL AND EXISTS (SELECT 1 FROM public.pmo_funding_scenarios WHERE name = v_name) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A scenario with this name already exists.'))));
  END IF;
  v_note := nullif(btrim(coalesce(p_note, '')), '');
  IF v_note IS NOT NULL AND (char_length(v_note) > 1000 OR v_note ~ '[<>]') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 1000 characters of plain text.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_funding_scenarios (name, funding_level, note, is_active, created_by)
    VALUES (v_name, p_funding_level, v_note, coalesce(p_is_active, true), a) RETURNING id INTO rid;
    PERFORM public.log_audit_write('pmo_funding_scenario_created', 'pmo_funding_scenario', rid::text, NULL,
      jsonb_build_object('name', v_name, 'funding_level', p_funding_level), btrim(p_reason));
    RETURN rid;
  END IF;
  SELECT * INTO sc FROM public.pmo_funding_scenarios WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The scenario does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> sc.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_funding_scenarios WHERE name = v_name AND id <> p_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A scenario with this name already exists.'))));
  END IF;
  UPDATE public.pmo_funding_scenarios SET name = v_name, funding_level = p_funding_level, note = v_note,
    is_active = coalesce(p_is_active, sc.is_active), updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_funding_scenario_updated', 'pmo_funding_scenario', p_id::text,
    jsonb_build_object('name', sc.name, 'funding_level', sc.funding_level, 'is_active', sc.is_active),
    jsonb_build_object('name', v_name, 'funding_level', p_funding_level, 'is_active', coalesce(p_is_active, sc.is_active)), btrim(p_reason));
  RETURN p_id;
END $$;

-- The what-if allocation of one funding scenario (admin.settings view). Accepted demands are committed funding;
-- scored (undecided) demands are then taken in total-score order until the level runs out. Each line carries its
-- site and region, and the crew count of the region comes from the capacity plan (capacity_plan_state()), so the
-- scenario reads the shared capacity data instead of rebuilding it.
CREATE OR REPLACE FUNCTION public.pmo_funding_scenario_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sc public.pmo_funding_scenarios%ROWTYPE; cap jsonb; remaining numeric; lines jsonb := '[]'::jsonb;
  r record; crews int; running numeric;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo funding scenarios: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO sc FROM public.pmo_funding_scenarios WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The scenario does not exist.')); END IF;
  BEGIN
    SELECT public.capacity_plan_state() INTO cap;
  EXCEPTION WHEN OTHERS THEN cap := NULL;
  END;
  remaining := sc.funding_level;
  FOR r IN
    SELECT d.id, d.code, d.title, d.site_id, s.name AS site_name, s.region_id, d.requested_amount,
           d.status, d.total_score, d.funding_amount
      FROM public.pmo_demands d JOIN public.sites s ON s.id = d.site_id
     WHERE d.status IN ('accepted', 'scored')
     ORDER BY (d.status = 'accepted') DESC, d.total_score DESC NULLS LAST, d.created_at
  LOOP
    crews := NULL;
    IF cap IS NOT NULL THEN
      SELECT count(*)::int INTO crews FROM jsonb_array_elements(cap -> 'crews') c WHERE (c ->> 'region_id')::int = r.region_id;
    END IF;
    IF r.status = 'accepted' THEN
      running := r.funding_amount;
      remaining := remaining - r.funding_amount;
      lines := lines || jsonb_build_object('id', r.id, 'code', r.code, 'title', r.title, 'site_id', r.site_id,
        'site_name', r.site_name, 'region_id', r.region_id, 'crews_in_region', crews, 'requested_amount', r.requested_amount,
        'status', r.status, 'total_score', r.total_score, 'funding_amount', r.funding_amount, 'included', true, 'committed', true);
    ELSIF r.total_score IS NOT NULL AND r.requested_amount <= remaining THEN
      running := r.requested_amount;
      remaining := remaining - r.requested_amount;
      lines := lines || jsonb_build_object('id', r.id, 'code', r.code, 'title', r.title, 'site_id', r.site_id,
        'site_name', r.site_name, 'region_id', r.region_id, 'crews_in_region', crews, 'requested_amount', r.requested_amount,
        'status', r.status, 'total_score', r.total_score, 'funding_amount', r.requested_amount, 'included', true, 'committed', false);
    ELSE
      lines := lines || jsonb_build_object('id', r.id, 'code', r.code, 'title', r.title, 'site_id', r.site_id,
        'site_name', r.site_name, 'region_id', r.region_id, 'crews_in_region', crews, 'requested_amount', r.requested_amount,
        'status', r.status, 'total_score', r.total_score, 'funding_amount', NULL, 'included', false, 'committed', false);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('id', sc.id, 'name', sc.name, 'funding_level', sc.funding_level, 'note', sc.note,
    'is_active', sc.is_active, 'remaining', greatest(remaining, 0), 'lines', lines);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_settings_json()', 'admin_save_pmo_settings(jsonb,text,integer)',
                           'pmo_demand_row(uuid)', 'pmo_demands_json(text)', 'me_pmo_demands_json()', 'pmo_demand_scores_json(uuid)',
                           'me_pmo_demand_submit(text,text,uuid,numeric)', 'pmo_demand_score(uuid,jsonb,text,integer)',
                           'pmo_demand_decide(uuid,text,numeric,text,integer,uuid)', 'me_pmo_demand_withdraw(uuid,text)',
                           'pmo_funding_scenarios_json()', 'admin_save_pmo_funding_scenario(uuid,text,numeric,text,boolean,text,integer)',
                           'pmo_funding_scenario_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): demands, scores and scenarios are decision records tied to users (who are deactivated,
-- never deleted), so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_demands''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''pmo_demands'', ''pmo_demand_scores'', ''pmo_funding_scenarios''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.pmo_demands TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.pmo_demand_scores TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.pmo_funding_scenarios TO pmis_reset_owner;

-- Engine F (10920): one decision record. Guarded so this carrier also applies before 10920 merges;
-- merge order is 10920 first, then this carrier attaches its area trigger.
DO $$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('funding');
  END IF;
END $$;
