-- 9690_pmo_programmes: programme management (PMO bundle J-4, H-01, 2026-12-11; decisions Q-1, Q-4, N-project rule).
-- Mirror: db/sql/9690_pmo_programmes.sql (kept byte-identical to prisma/migrations/9690_pmo_programmes/migration.sql).
--
-- WHAT THIS ADDS. On main there is no programme object: "programme totals" are labels only in the PMO-01
-- dashboard, and a project has no container above it. This migration adds the real object, plus the shared
-- helpers and the settings document every other J-4 migration builds on:
--   1. pmo_programmes: a programme (code, names, manager, status, lifecycle stage) inside one portfolio.
--      A programme holds any number of projects (N-project rule: no fixed limit anywhere); a project
--      belongs to exactly one programme (UNIQUE project_id on the link table), so a project cannot sit in
--      two programmes. Programme status: draft, active, on_hold, closed. Lifecycle stage: initiating,
--      planning, executing, closing, closed.
--   2. pmo_programme_projects: the programme <- project links (project_id is a LOGICAL reference until
--      J-1 merges: the conditional foreign key below is added when public.projects exists, and is recorded
--      as absent by pmo_features_refs_json() until then. Merge order is J-1 first, then J-4; if J-4 ever
--      lands first, the follow-up is the same DO block re-run at rebase time).
--   3. The J-4 settings document ('pmo.features.settings'): one versioned JSON holding the toggles and
--      knobs of all sixteen H items, read through pmo_feature_setting() with documented defaults. Every
--      switch that gates behaviour defaults OFF. No secret is ever stored here (keys are entered by the
--      customer admin at install through Settings; the isolated-env trial uses a test double).
--   4. pmo_features_can_view_portfolio() / pmo_features_can_view_project() /
--      pmo_features_visible_project_ids(): membership gating that degrades safely before J-1 merges — a
--      System Admin sees everything; anyone else sees only the portfolios they belong to once the J-1
--      membership table exists, and nothing but their own admin scope before that (never every project).
--   5. pmo_features_refs_json(): the explicit dependency record, in the database: for every carrier this
--      bundle builds on (J-1, #3722, #3393, #1550, #3799, #2928/#3829, #1933, #3864, J-2, J-3) whether its
--      objects are present yet and which PR carries them.
--   6. pmo_programme_save() / pmo_programme_project_add() / pmo_programme_project_remove(): guarded
--      writers (admin.settings edit, a reason, If-Match on row_version, audited).
--   7. pmo_programmes_json() / pmo_programme_json() / pmo_programme_rollup(): readers. The rollup counts
--      projects and sites and reports the benefit basis; a site count is reported only when the J-1 site
--      link exists, and a benefit total only when the J-1 benefit reviews exist — otherwise the basis
--      says so and no number is invented.
-- DEPENDENCIES. J-1 (projects, portfolios, membership, benefit reviews). No behaviour change to old migrations.
-- EXPLICIT PROGRAMME ENTITY (architecture P5, 2026-12-12). Portfolio > programmes + direct projects:
-- a programme is a first-class entity with sponsor, benefits owner (who owns benefits after closure),
-- description ar/en, planned dates and budget (amount + currency). Membership consistency is enforced,
-- never silently repaired: a project may join a programme only when its portfolio membership (J-1
-- pmo_portfolio_projects, when present) is the programme's portfolio, and a programme may not move
-- portfolio while its projects belong to another. Settings programmes.enabled /
-- require_sponsor_on_active / require_benefits_owner_on_close are complete settings, OFF by default
-- (while enabled is OFF, creating a programme is refused only if an admin turned the layer on and
-- then off again -- existing programmes stay readable; see pmo_programme_save). Programme save and
-- project membership emit pmo/programme_changed to the #3471 orchestration intake when present
-- (canonical occurrence_key, intake OFF = no-op).
-- RESET. pmo_programmes is configuration (KEEP); pmo_programme_projects is project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_programmes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id    uuid NOT NULL,
  code            text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 40),
  name_en         text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar         text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  manager_id      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  sponsor_id      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  benefits_owner_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  description_en  text CHECK (description_en IS NULL OR char_length(description_en) <= 4000),
  description_ar  text CHECK (description_ar IS NULL OR char_length(description_ar) <= 4000),
  planned_start   date,
  planned_end     date CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  budget_amount   numeric CHECK (budget_amount IS NULL OR budget_amount >= 0),
  budget_currency text CHECK (budget_currency IS NULL OR budget_currency ~ '^[A-Z]{3}$'),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'on_hold', 'closed')),
  lifecycle_stage text NOT NULL DEFAULT 'initiating' CHECK (lifecycle_stage IN ('initiating', 'planning', 'executing', 'closing', 'closed')),
  created_by      uuid REFERENCES public.users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  row_version     integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_programmes_portfolio ON public.pmo_programmes (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_programmes_status ON public.pmo_programmes (status);

CREATE TABLE IF NOT EXISTS public.pmo_programme_projects (
  programme_id uuid NOT NULL REFERENCES public.pmo_programmes (id) ON DELETE CASCADE,
  project_id   uuid NOT NULL,
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (programme_id, project_id),
  UNIQUE (project_id)
);
CREATE INDEX IF NOT EXISTS pmo_programme_projects_programme ON public.pmo_programme_projects (programme_id);

-- The J-4 settings document: one versioned JSON for the sixteen H items. Every behaviour gate defaults OFF.
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.features.settings',
  '{"version":0,"programmes":{"enabled":false,"rollup_enabled":false,"require_sponsor_on_active":false,"require_benefits_owner_on_close":false},"dependencies":{"board_enabled":false},"change_control":{"enforcement_enabled":false,"require_ccb_decision":true,"plc_change_enabled":false,"plc_kill_switch":false,"plc_require_all_impacts":true,"plc_new_baseline_on_approval":true,"plc_retain_previous_baseline":true,"plc_requester_cannot_approve":true,"plc_mandatory_gate_feasibility":true,"plc_feasibility_evidence_required":true,"plc_updated_rationale_required":true,"plc_stop_blocks_gate":true},"monte_carlo":{"enabled":false,"iterations":2000,"confidence_pct":80},"optimization":{"enabled":false},"capacity":{"heatmap_enabled":false,"forecast_horizon_weeks":8},"ai":{"forecast_enabled":false,"assistant_enabled":false},"stakeholders":{"enabled":false},"audit":{"packages_enabled":false},"roadmap":{"enabled":false},"lessons":{"mandatory_at_gate":false,"mandatory_at_closure":false,"auto_suggest_enabled":true},"benefits":{"rollup_enabled":false},"comments":{"enabled":false},"documents":{"controlled_enabled":false},"portal":{"enabled":false}}'::jsonb,
  'PMO features settings document (migration 9690): toggles and knobs of the J-4 missing-features bundle H-01..H-16. Every behaviour gate defaults OFF.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- A single setting out of the document, with its documented default when the document has no value yet.
CREATE OR REPLACE FUNCTION public.pmo_feature_setting(p_path text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_path
    WHEN 'programmes.enabled' THEN coalesce((SELECT value -> 'programmes' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'programmes.rollup_enabled' THEN coalesce((SELECT value -> 'programmes' -> 'rollup_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'programmes.require_sponsor_on_active' THEN coalesce((SELECT value -> 'programmes' -> 'require_sponsor_on_active' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'programmes.require_benefits_owner_on_close' THEN coalesce((SELECT value -> 'programmes' -> 'require_benefits_owner_on_close' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'dependencies.board_enabled' THEN coalesce((SELECT value -> 'dependencies' -> 'board_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'change_control.enforcement_enabled' THEN coalesce((SELECT value -> 'change_control' -> 'enforcement_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'change_control.require_ccb_decision' THEN coalesce((SELECT value -> 'change_control' -> 'require_ccb_decision' FROM public.settings WHERE key = 'pmo.features.settings'), 'true'::jsonb)
    WHEN 'change_control.plc_change_enabled' THEN coalesce((SELECT value -> 'change_control' -> 'plc_change_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'change_control.plc_kill_switch' THEN coalesce((SELECT value -> 'change_control' -> 'plc_kill_switch' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'monte_carlo.enabled' THEN coalesce((SELECT value -> 'monte_carlo' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'monte_carlo.iterations' THEN coalesce((SELECT value -> 'monte_carlo' -> 'iterations' FROM public.settings WHERE key = 'pmo.features.settings'), '2000'::jsonb)
    WHEN 'monte_carlo.confidence_pct' THEN coalesce((SELECT value -> 'monte_carlo' -> 'confidence_pct' FROM public.settings WHERE key = 'pmo.features.settings'), '80'::jsonb)
    WHEN 'optimization.enabled' THEN coalesce((SELECT value -> 'optimization' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'capacity.heatmap_enabled' THEN coalesce((SELECT value -> 'capacity' -> 'heatmap_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'capacity.forecast_horizon_weeks' THEN coalesce((SELECT value -> 'capacity' -> 'forecast_horizon_weeks' FROM public.settings WHERE key = 'pmo.features.settings'), '8'::jsonb)
    WHEN 'ai.forecast_enabled' THEN coalesce((SELECT value -> 'ai' -> 'forecast_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'ai.assistant_enabled' THEN coalesce((SELECT value -> 'ai' -> 'assistant_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'stakeholders.enabled' THEN coalesce((SELECT value -> 'stakeholders' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'audit.packages_enabled' THEN coalesce((SELECT value -> 'audit' -> 'packages_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'roadmap.enabled' THEN coalesce((SELECT value -> 'roadmap' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'lessons.mandatory_at_gate' THEN coalesce((SELECT value -> 'lessons' -> 'mandatory_at_gate' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'lessons.mandatory_at_closure' THEN coalesce((SELECT value -> 'lessons' -> 'mandatory_at_closure' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'lessons.auto_suggest_enabled' THEN coalesce((SELECT value -> 'lessons' -> 'auto_suggest_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'true'::jsonb)
    WHEN 'benefits.rollup_enabled' THEN coalesce((SELECT value -> 'benefits' -> 'rollup_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'comments.enabled' THEN coalesce((SELECT value -> 'comments' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'documents.controlled_enabled' THEN coalesce((SELECT value -> 'documents' -> 'controlled_enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    WHEN 'portal.enabled' THEN coalesce((SELECT value -> 'portal' -> 'enabled' FROM public.settings WHERE key = 'pmo.features.settings'), 'false'::jsonb)
    ELSE NULL::jsonb END $$;

-- The J-4 settings document as the API serves it (GET /settings/pmo-features). Missing rows serve the defaults.
CREATE OR REPLACE FUNCTION public.pmo_features_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT jsonb_build_object(
    'version', coalesce((value ->> 'version')::int, 0),
    'programmes', coalesce(value -> 'programmes', '{"enabled":false,"rollup_enabled":false,"require_sponsor_on_active":false,"require_benefits_owner_on_close":false}'::jsonb),
    'dependencies', coalesce(value -> 'dependencies', '{"board_enabled":false}'::jsonb),
    'change_control', '{"enforcement_enabled":false,"require_ccb_decision":true,"plc_change_enabled":false,"plc_kill_switch":false,"plc_require_all_impacts":true,"plc_new_baseline_on_approval":true,"plc_retain_previous_baseline":true,"plc_requester_cannot_approve":true,"plc_mandatory_gate_feasibility":true,"plc_feasibility_evidence_required":true,"plc_updated_rationale_required":true,"plc_stop_blocks_gate":true}'::jsonb || coalesce(value -> 'change_control', '{}'::jsonb),
    'monte_carlo', coalesce(value -> 'monte_carlo', '{"enabled":false,"iterations":2000,"confidence_pct":80}'::jsonb),
    'optimization', coalesce(value -> 'optimization', '{"enabled":false}'::jsonb),
    'capacity', coalesce(value -> 'capacity', '{"heatmap_enabled":false,"forecast_horizon_weeks":8}'::jsonb),
    'ai', coalesce(value -> 'ai', '{"forecast_enabled":false,"assistant_enabled":false}'::jsonb),
    'stakeholders', coalesce(value -> 'stakeholders', '{"enabled":false}'::jsonb),
    'audit', coalesce(value -> 'audit', '{"packages_enabled":false}'::jsonb),
    'roadmap', coalesce(value -> 'roadmap', '{"enabled":false}'::jsonb),
    'lessons', coalesce(value -> 'lessons', '{"mandatory_at_gate":false,"mandatory_at_closure":false,"auto_suggest_enabled":true}'::jsonb),
    'benefits', coalesce(value -> 'benefits', '{"enabled":false,"rollup_enabled":false,"require_sponsor_on_active":false,"require_benefits_owner_on_close":false}'::jsonb),
    'comments', coalesce(value -> 'comments', '{"enabled":false}'::jsonb),
    'documents', coalesce(value -> 'documents', '{"controlled_enabled":false}'::jsonb),
    'portal', coalesce(value -> 'portal', '{"enabled":false}'::jsonb),
    'updated_at', updated_at,
    'updated_by', updated_by)
  FROM public.settings WHERE key = 'pmo.features.settings'),
  jsonb_build_object('version', 0,
    'programmes', '{"enabled":false,"rollup_enabled":false,"require_sponsor_on_active":false,"require_benefits_owner_on_close":false}'::jsonb,
    'dependencies', '{"board_enabled":false}'::jsonb,
    'change_control', '{"enforcement_enabled":false,"require_ccb_decision":true,"plc_change_enabled":false,"plc_kill_switch":false,"plc_require_all_impacts":true,"plc_new_baseline_on_approval":true,"plc_retain_previous_baseline":true,"plc_requester_cannot_approve":true,"plc_mandatory_gate_feasibility":true,"plc_feasibility_evidence_required":true,"plc_updated_rationale_required":true,"plc_stop_blocks_gate":true}'::jsonb,
    'monte_carlo', '{"enabled":false,"iterations":2000,"confidence_pct":80}'::jsonb,
    'optimization', '{"enabled":false}'::jsonb,
    'capacity', '{"heatmap_enabled":false,"forecast_horizon_weeks":8}'::jsonb,
    'ai', '{"forecast_enabled":false,"assistant_enabled":false}'::jsonb,
    'stakeholders', '{"enabled":false}'::jsonb,
    'audit', '{"packages_enabled":false}'::jsonb,
    'roadmap', '{"enabled":false}'::jsonb,
    'lessons', '{"mandatory_at_gate":false,"mandatory_at_closure":false,"auto_suggest_enabled":true}'::jsonb,
    'benefits', '{"enabled":false,"rollup_enabled":false,"require_sponsor_on_active":false,"require_benefits_owner_on_close":false}'::jsonb,
    'comments', '{"enabled":false}'::jsonb,
    'documents', '{"controlled_enabled":false}'::jsonb,
    'portal', '{"enabled":false}'::jsonb,
    'updated_at', NULL::timestamptz,
    'updated_by', NULL::uuid)) $$;

-- The writer of the J-4 settings document (PUT /settings/pmo-features): admin.settings edit, a reason, If-Match.
CREATE OR REPLACE FUNCTION public.admin_save_pmo_features_settings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('pmo.features.settings', '{"version":0}'::jsonb, 'PMO features settings document (migration 9690).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.features.settings' FOR UPDATE;
  cur := public.pmo_features_settings_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'required', 'A settings document is required.'))));
  END IF;
  IF (p_config -> 'monte_carlo' ->> 'iterations') IS NOT NULL AND ((p_config -> 'monte_carlo' ->> 'iterations')::numeric < 100 OR (p_config -> 'monte_carlo' ->> 'iterations')::numeric > 20000) THEN
    errs := errs || public.reg_err_item('/monte_carlo/iterations', 'invalid', '100 to 20000 iterations.');
  END IF;
  IF (p_config -> 'monte_carlo' ->> 'confidence_pct') IS NOT NULL AND ((p_config -> 'monte_carlo' ->> 'confidence_pct')::numeric < 50 OR (p_config -> 'monte_carlo' ->> 'confidence_pct')::numeric > 99) THEN
    errs := errs || public.reg_err_item('/monte_carlo/confidence_pct', 'invalid', '50 to 99 percent.');
  END IF;
  IF (p_config -> 'capacity' ->> 'forecast_horizon_weeks') IS NOT NULL AND ((p_config -> 'capacity' ->> 'forecast_horizon_weeks')::numeric < 1 OR (p_config -> 'capacity' ->> 'forecast_horizon_weeks')::numeric > 52) THEN
    errs := errs || public.reg_err_item('/capacity/forecast_horizon_weeks', 'invalid', '1 to 52 weeks.');
  END IF;
  -- PLC-072/073 locked guards: a stored document can never relax them.
  IF EXISTS (
    SELECT 1 FROM jsonb_each(coalesce(p_config -> 'change_control', '{}'::jsonb)) AS kv(k, v)
    WHERE kv.k IN ('plc_require_all_impacts','plc_new_baseline_on_approval','plc_retain_previous_baseline',
                   'plc_requester_cannot_approve','plc_mandatory_gate_feasibility',
                   'plc_feasibility_evidence_required','plc_updated_rationale_required','plc_stop_blocks_gate')
      AND kv.v IS DISTINCT FROM 'true'::jsonb
  ) THEN
    errs := errs || public.reg_err_item('/change_control', 'invalid', 'PLC-072/073 locked guards cannot be relaxed.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
      'version', v + 1,
      'programmes', (cur -> 'programmes') || coalesce(p_config -> 'programmes', '{}'::jsonb),
      'dependencies', (cur -> 'dependencies') || coalesce(p_config -> 'dependencies', '{}'::jsonb),
      'change_control', (cur -> 'change_control') || coalesce(p_config -> 'change_control', '{}'::jsonb),
      'monte_carlo', (cur -> 'monte_carlo') || coalesce(p_config -> 'monte_carlo', '{}'::jsonb),
      'optimization', (cur -> 'optimization') || coalesce(p_config -> 'optimization', '{}'::jsonb),
      'capacity', (cur -> 'capacity') || coalesce(p_config -> 'capacity', '{}'::jsonb),
      'ai', (cur -> 'ai') || coalesce(p_config -> 'ai', '{}'::jsonb),
      'stakeholders', (cur -> 'stakeholders') || coalesce(p_config -> 'stakeholders', '{}'::jsonb),
      'audit', (cur -> 'audit') || coalesce(p_config -> 'audit', '{}'::jsonb),
      'roadmap', (cur -> 'roadmap') || coalesce(p_config -> 'roadmap', '{}'::jsonb),
      'lessons', (cur -> 'lessons') || coalesce(p_config -> 'lessons', '{}'::jsonb),
      'benefits', (cur -> 'benefits') || coalesce(p_config -> 'benefits', '{}'::jsonb),
      'comments', (cur -> 'comments') || coalesce(p_config -> 'comments', '{}'::jsonb),
      'documents', (cur -> 'documents') || coalesce(p_config -> 'documents', '{}'::jsonb),
      'portal', (cur -> 'portal') || coalesce(p_config -> 'portal', '{}'::jsonb)),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'pmo.features.settings';
  after := public.pmo_features_settings_json();
  PERFORM public.log_audit_write('pmo_features_settings_update', 'setting', 'pmo.features.settings', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- Membership gating that degrades safely before J-1 merges: a System Admin sees everything; anyone else sees
-- only the portfolios they belong to once the J-1 membership table exists, and nothing before that.
CREATE OR REPLACE FUNCTION public.pmo_features_can_view_portfolio(p_user uuid, p_portfolio uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF to_regclass('public.pmo_portfolio_members') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = $1 AND m.user_id = $2)' INTO ok USING p_portfolio, p_user;
  RETURN coalesce(ok, false);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_features_can_view_project(p_user uuid, p_project uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF to_regprocedure('public.pmo_member_project_ids(uuid)') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT $1 = ANY (public.pmo_member_project_ids($2))' INTO ok USING p_project, p_user;
  RETURN coalesce(ok, false);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_features_visible_project_ids(p_user uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[];
BEGIN
  IF public.app_user_is_system_admin(p_user) THEN
    IF to_regclass('public.projects') IS NULL THEN RETURN '{}'::uuid[]; END IF;
    EXECUTE 'SELECT coalesce(array_agg(id), ''{}''::uuid[]) FROM public.projects' INTO ids;
    RETURN ids;
  END IF;
  IF to_regprocedure('public.pmo_member_project_ids(uuid)') IS NULL THEN RETURN '{}'::uuid[]; END IF;
  EXECUTE 'SELECT public.pmo_member_project_ids($1)' INTO ids USING p_user;
  RETURN coalesce(ids, '{}'::uuid[]);
END $$;

-- The explicit dependency record, in the database: for every carrier this bundle builds on, whether its
-- objects are present yet and which PR carries them. Nothing here is guessed: presence is probed live.
CREATE OR REPLACE FUNCTION public.pmo_features_refs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE risk_def text; cap_def text;
BEGIN
  IF to_regprocedure('public.system_values_catalogue()') IS NOT NULL THEN
    risk_def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  END IF;
  IF to_regprocedure('public.capacity_plan_cfg()') IS NOT NULL THEN
    cap_def := pg_get_functiondef('public.capacity_plan_cfg()'::regprocedure);
  END IF;
  RETURN jsonb_build_object('dependencies', jsonb_build_array(
    jsonb_build_object('key', 'j1_projects', 'carrier', 'J-1 (9643)', 'present', to_regclass('public.projects') IS NOT NULL, 'note', 'The project object; programme, dependency, roadmap and rollup links resolve against it.'),
    jsonb_build_object('key', 'j1_portfolios', 'carrier', 'J-1 (9643)', 'present', to_regclass('public.pmo_portfolios') IS NOT NULL, 'note', 'One portfolio model (decision Q-1); membership restricts what the dashboard shows.'),
    jsonb_build_object('key', 'j1_benefit_reviews', 'carrier', 'J-1 (9646)', 'present', to_regclass('public.pmo_benefit_reviews') IS NOT NULL, 'note', 'Realized benefit values; the H-15 rollup aggregates them.'),
    jsonb_build_object('key', 'j1_benefit_goal_links', 'carrier', 'J-1 (9646)', 'present', to_regclass('public.pmo_benefit_goal_links') IS NOT NULL, 'note', 'Benefit-to-goal links; the H-15 rollup groups by goal through them.'),
    jsonb_build_object('key', 'dep_links_3722', 'carrier', '#3722 (9528)', 'present', to_regclass('public.task_predecessors') IS NOT NULL, 'note', 'Typed dependency links (finish-start, start-start, finish-finish, start-finish) reused by H-03.'),
    jsonb_build_object('key', 'schedule_risk_feed', 'carrier', '#3393 (8601)', 'present', coalesce(position('"group": "schedule_risk"' IN coalesce(risk_def, '')) > 0, false), 'note', 'Per-site Monte Carlo settings group; H-04 feeds from its per-site outputs.'),
    jsonb_build_object('key', 'capacity_plan_1550', 'carrier', '#1550 (1463)', 'present', coalesce(position('by_person' IN coalesce(cap_def, '')) > 0, false), 'note', 'Capacity by person in hours; H-06 heatmaps read the person list and weekly hours from it.'),
    jsonb_build_object('key', 'ai_ask_3799', 'carrier', '#3799 (9588)', 'present', to_regprocedure('public.ai_call_begin(text,text,text,integer,text)') IS NOT NULL, 'note', 'Free-form ask; H-09 links assistant turns to an ask call when one is supplied.'),
    jsonb_build_object('key', 'retention_2928', 'carrier', '#2928 (2928) or #3829 (1844, HELD)', 'present', to_regclass('public.audit_log_archive') IS NOT NULL, 'note', 'Audit-log retention with archive-before-purge; H-10 evidence bundles cite it.'),
    jsonb_build_object('key', 'what_if_1933', 'carrier', '#1933 (2681)', 'present', to_regclass('public.what_if_scenarios') IS NOT NULL, 'note', 'What-if scenarios; H-05 portfolio scenarios link to one when it exists.'),
    jsonb_build_object('key', 'benefits_register_3864', 'carrier', '#3864 (9628)', 'present', EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'benefits_realization'), 'note', 'The benefits register (register_records); benefit ids are logical references to it.'),
    jsonb_build_object('key', 'bundle_j2', 'carrier', 'PMO bundle J-2 (gates, automation)', 'present', false, 'note', 'Gate decisions and the automation log feed H-07, H-10, H-13 and H-14 when J-2 lands.'),
    jsonb_build_object('key', 'bundle_j3', 'carrier', 'PMO bundle J-3 (baseline writer, H-08 actuals)', 'present', false, 'note', 'The approved baseline writer and the actuals feed feed H-07 re-freeze and H-04/H-15 inputs when J-3 lands.')
  ));
END $$;

-- One programme as the API serves it, with its projects. Project codes resolve only once J-1 lands.
CREATE OR REPLACE FUNCTION public.pmo_programme_json(p_programme uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; projs jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'manager_id', p.manager_id, 'sponsor_id', p.sponsor_id, 'benefits_owner_id', p.benefits_owner_id,
      'description_en', p.description_en, 'description_ar', p.description_ar,
      'planned_start', p.planned_start, 'planned_end', p.planned_end,
      'budget_amount', p.budget_amount, 'budget_currency', p.budget_currency,
      'status', p.status, 'lifecycle_stage', p.lifecycle_stage,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'portfolio_basis', CASE WHEN to_regclass('public.pmo_portfolios') IS NULL THEN 'unresolved_until_j1' ELSE 'resolved' END)
    INTO r FROM public.pmo_programmes p WHERE p.id = p_programme;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, (r ->> 'portfolio_id')::uuid) THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regclass('public.projects') IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', pp.project_id, 'code', NULL, 'name_en', NULL, 'status', NULL) ORDER BY pp.created_at), '[]'::jsonb)
      INTO projs FROM public.pmo_programme_projects pp WHERE pp.programme_id = p_programme;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', pp.project_id, 'code', pr.code, 'name_en', pr.name_en, 'status', pr.status) ORDER BY pp.created_at), '[]'::jsonb)
      INTO projs FROM public.pmo_programme_projects pp LEFT JOIN public.projects pr ON pr.id = pp.project_id WHERE pp.programme_id = p_programme;
  END IF;
  RETURN r || jsonb_build_object('projects', projs, 'project_count', jsonb_array_length(projs));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programmes_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'manager_id', p.manager_id, 'sponsor_id', p.sponsor_id, 'benefits_owner_id', p.benefits_owner_id,
      'planned_start', p.planned_start, 'planned_end', p.planned_end,
      'budget_amount', p.budget_amount, 'budget_currency', p.budget_currency,
      'status', p.status, 'lifecycle_stage', p.lifecycle_stage,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'project_count', (SELECT count(*)::int FROM public.pmo_programme_projects pp WHERE pp.programme_id = p.id))
    ORDER BY p.code), '[]'::jsonb)
    INTO rows FROM public.pmo_programmes p
    WHERE public.pmo_features_can_view_portfolio(p_user, p.portfolio_id);
  RETURN jsonb_build_object('programmes', rows, 'total', jsonb_array_length(rows));
END $$;

-- The programme rollup: project and site counts, status split, benefit basis. No number is invented:
-- a site count needs the J-1 site link, a benefit total needs the J-1 benefit reviews.
CREATE OR REPLACE FUNCTION public.pmo_programme_rollup(p_programme uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; pid uuid; sites int; by_status jsonb; ben jsonb;
BEGIN
  SELECT jsonb_build_object('id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code, 'name_en', p.name_en, 'status', p.status)
    INTO r FROM public.pmo_programmes p WHERE p.id = p_programme;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, (r ->> 'portfolio_id')::uuid) THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regclass('public.projects') IS NULL OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
    sites := NULL; by_status := '[]'::jsonb;
  ELSE
    SELECT count(*)::int INTO sites FROM public.sites s JOIN public.pmo_programme_projects pp ON pp.project_id = s.project_id WHERE pp.programme_id = p_programme;
    SELECT coalesce(jsonb_agg(jsonb_build_object('status', x.status, 'projects', x.n) ORDER BY x.status), '[]'::jsonb) INTO by_status
      FROM (SELECT pr.status, count(*)::int AS n FROM public.pmo_programme_projects pp JOIN public.projects pr ON pr.id = pp.project_id WHERE pp.programme_id = p_programme GROUP BY pr.status) x;
  END IF;
  IF to_regclass('public.pmo_benefit_reviews') IS NULL THEN
    ben := jsonb_build_object('basis', 'unavailable_until_j1', 'realized_total', NULL);
  ELSE
    EXECUTE 'SELECT jsonb_build_object(''basis'', ''benefit_reviews'', ''realized_total'', coalesce(sum(br.realized_value), 0)::numeric) FROM public.pmo_benefit_reviews br WHERE br.benefit_id = ANY (SELECT pp.project_id FROM public.pmo_programme_projects pp WHERE pp.programme_id = $1)' INTO ben USING p_programme;
  END IF;
  RETURN r || jsonb_build_object(
    'project_count', (SELECT count(*)::int FROM public.pmo_programme_projects pp WHERE pp.programme_id = p_programme),
    'site_count', sites,
    'site_basis', CASE WHEN sites IS NULL THEN 'unavailable_until_j1' ELSE 'sites' END,
    'by_status', by_status,
    'benefits', ben);
END $$;

-- Writers: admin.settings edit, a reason, If-Match on row_version. The portfolio must exist once J-1 lands;
-- before that the link is recorded as unresolved (the refs endpoint says so) rather than refused.
DROP FUNCTION IF EXISTS public.pmo_programme_save(uuid, uuid, text, text, text, uuid, text, text, text, integer);
CREATE OR REPLACE FUNCTION public.pmo_programme_save(p_id uuid, p_portfolio_id uuid, p_code text, p_name_en text, p_name_ar text, p_manager_id uuid, p_status text, p_lifecycle_stage text, p_reason text, p_version integer,
  p_sponsor_id uuid DEFAULT NULL, p_benefits_owner_id uuid DEFAULT NULL,
  p_description_en text DEFAULT NULL, p_description_ar text DEFAULT NULL,
  p_planned_start date DEFAULT NULL, p_planned_end date DEFAULT NULL,
  p_budget_amount numeric DEFAULT NULL, p_budget_currency text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_programmes%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active', 'on_hold', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, active, on_hold or closed.'))));
  END IF;
  IF p_lifecycle_stage IS NULL OR p_lifecycle_stage NOT IN ('initiating', 'planning', 'executing', 'closing', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lifecycle_stage', 'invalid', 'initiating, planning, executing, closing or closed.'))));
  END IF;
  IF p_manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_manager_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/manager_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_sponsor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_sponsor_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/sponsor_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_benefits_owner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_benefits_owner_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/benefits_owner_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_planned_start IS NOT NULL AND p_planned_end IS NOT NULL AND p_planned_end < p_planned_start THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/planned_end', 'invalid', 'Planned end is before planned start.'))));
  END IF;
  IF p_budget_amount IS NOT NULL AND p_budget_amount < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/budget_amount', 'invalid', 'Not negative.'))));
  END IF;
  IF p_budget_currency IS NOT NULL AND upper(p_budget_currency) !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/budget_currency', 'invalid', 'A 3-letter currency code.'))));
  END IF;
  -- Settings gates (OFF by default): sponsor on active, benefits owner on close.
  IF p_status = 'active' AND coalesce((public.pmo_feature_setting('programmes.require_sponsor_on_active'))::boolean, false)
     AND p_sponsor_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/sponsor_id', 'required', 'An active programme needs a sponsor (settings).'))));
  END IF;
  IF (p_status = 'closed' OR p_lifecycle_stage = 'closed')
     AND coalesce((public.pmo_feature_setting('programmes.require_benefits_owner_on_close'))::boolean, false)
     AND p_benefits_owner_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/benefits_owner_id', 'required', 'Closing needs a benefits owner (settings).'))));
  END IF;
  -- A programme may not move portfolio while its projects belong to another (never silently repaired).
  IF p_id IS NOT NULL AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.pmo_programme_projects pp
       JOIN public.pmo_portfolio_projects pf ON pf.project_id = pp.project_id
       WHERE pp.programme_id = p_id AND pf.portfolio_id IS DISTINCT FROM p_portfolio_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Programme projects belong to another portfolio; move the projects first.'));
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portfolio_id', 'unknown', 'No such portfolio.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_programmes p WHERE p.code = btrim(p_code) AND p.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A programme with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_programmes (portfolio_id, code, name_en, name_ar, manager_id, sponsor_id, benefits_owner_id,
      description_en, description_ar, planned_start, planned_end, budget_amount, budget_currency, status, lifecycle_stage, created_by)
    VALUES (p_portfolio_id, btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_manager_id,
      p_sponsor_id, p_benefits_owner_id, NULLIF(btrim(coalesce(p_description_en, '')), ''), NULLIF(btrim(coalesce(p_description_ar, '')), ''),
      p_planned_start, p_planned_end, p_budget_amount, upper(p_budget_currency), p_status, p_lifecycle_stage, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_programmes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_programme_json(p_id, public.app_actor());
    UPDATE public.pmo_programmes SET portfolio_id = p_portfolio_id, code = btrim(p_code), name_en = btrim(p_name_en),
      name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''), manager_id = p_manager_id,
      sponsor_id = p_sponsor_id, benefits_owner_id = p_benefits_owner_id,
      description_en = NULLIF(btrim(coalesce(p_description_en, '')), ''), description_ar = NULLIF(btrim(coalesce(p_description_ar, '')), ''),
      planned_start = p_planned_start, planned_end = p_planned_end,
      budget_amount = p_budget_amount, budget_currency = upper(p_budget_currency), status = p_status,
      lifecycle_stage = p_lifecycle_stage, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_programme_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_programme_create' ELSE 'pmo_programme_update' END, 'programme', nid::text, before, after, btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'programme_changed',
        jsonb_build_object('occurrence_key', 'programme:' || nid::text || ':v' || (after ->> 'row_version'),
          'programme_id', nid::text, 'portfolio_id', p_portfolio_id::text, 'status', p_status, 'label', btrim(p_code)),
        'programme:' || nid::text || ':v' || (after ->> 'row_version');
  END IF;
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_project_add(p_programme uuid, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE found uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT id INTO found FROM public.pmo_programmes WHERE id = p_programme;
  IF found IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = p_project) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'unknown', 'No such project.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_programme_projects pp WHERE pp.project_id = p_project AND pp.programme_id IS DISTINCT FROM p_programme) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project is already in another programme.'));
  END IF;
  -- Portfolio consistency (P5): the project's portfolio must be the programme's portfolio.
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.pmo_portfolio_projects pf
       JOIN public.pmo_programmes pr ON pr.id = p_programme
       WHERE pf.project_id = p_project AND pf.portfolio_id IS DISTINCT FROM pr.portfolio_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project belongs to another portfolio than the programme.'));
  END IF;
  INSERT INTO public.pmo_programme_projects (programme_id, project_id, created_by) VALUES (p_programme, p_project, public.app_actor())
  ON CONFLICT (programme_id, project_id) DO NOTHING;
  PERFORM public.log_audit_write('pmo_programme_project_add', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'project_id', p_project), btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'programme_changed',
        jsonb_build_object('occurrence_key', 'programme-project:' || p_programme::text || ':' || p_project::text,
          'programme_id', p_programme::text, 'project_id', p_project::text),
        'programme-project:' || p_programme::text || ':' || p_project::text;
  END IF;
  RETURN public.pmo_programme_json(p_programme, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_project_remove(p_programme uuid, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp WHERE pp.programme_id = p_programme AND pp.project_id = p_project) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  DELETE FROM public.pmo_programme_projects WHERE programme_id = p_programme AND project_id = p_project;
  PERFORM public.log_audit_write('pmo_programme_project_remove', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'project_id', p_project), btrim(p_reason));
  RETURN public.pmo_programme_json(p_programme, public.app_actor());
END $$;

-- Conditional foreign keys: added when the J-1 tables exist (merge order J-1 first). A project in a programme
-- is still exactly one programme (UNIQUE project_id) even before the key lands.
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_programme_projects_project_fk') THEN
    ALTER TABLE public.pmo_programme_projects ADD CONSTRAINT pmo_programme_projects_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_programmes_portfolio_fk') THEN
    ALTER TABLE public.pmo_programmes ADD CONSTRAINT pmo_programmes_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
  END IF;
END $$;

-- Row-level security: the tables are closed to the application role (REVOKE ALL, repeated in app_grants.sql,
-- which re-runs the blanket grant on every deploy) and reached only through SECURITY DEFINER functions owned
-- by pmis_definer, so row security is ENABLED and FORCED with no policy except the seed-write policy.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_programmes', 'pmo_programme_projects'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_programmes', 'pmo_programme_projects'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_programmes TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_programme_projects TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_feature_setting(text)', 'pmo_features_settings_json()', 'admin_save_pmo_features_settings(jsonb,text,integer)',
                           'pmo_features_can_view_portfolio(uuid,uuid)', 'pmo_features_can_view_project(uuid,uuid)',
                           'pmo_features_visible_project_ids(uuid)', 'pmo_features_refs_json()',
                           'pmo_programme_json(uuid,uuid)', 'pmo_programmes_json(uuid)', 'pmo_programme_rollup(uuid,uuid)',
                           'pmo_programme_save(uuid,uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid,text,text,date,date,numeric,text)',
                           'pmo_programme_project_add(uuid,uuid,text)', 'pmo_programme_project_remove(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_feature_setting(text)', 'pmo_features_settings_json()', 'pmo_features_refs_json()',
                             'pmo_features_can_view_portfolio(uuid,uuid)', 'pmo_features_can_view_project(uuid,uuid)',
                             'pmo_features_visible_project_ids(uuid)', 'pmo_programme_json(uuid,uuid)', 'pmo_programmes_json(uuid)',
                             'pmo_programme_rollup(uuid,uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    FOREACH f IN ARRAY ARRAY['admin_save_pmo_features_settings(jsonb,text,integer)',
                             'pmo_programme_save(uuid,uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid,text,text,date,date,numeric,text)',
                             'pmo_programme_project_add(uuid,uuid,text)', 'pmo_programme_project_remove(uuid,uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_programme_projects''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_programme_projects'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_programmes'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_programme_projects''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_programme_projects'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;

-- Settings registry declaration (9639): the key seeded above is declared with its owner door and screen.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.features.settings', 'pmo', 'object', '{"version": 0}'::jsonb, 'admin_save_pmo_features_settings', '/settings/data/features', 'PMO features settings document: toggles and knobs of the PMO bundle, off by default (migration 9690).', 'pmo settings registry: key seeded in this migration, declared with its seed shape', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"data/features","label_en":"PMO features","label_ar":"مزايا مكتب إدارة المشاريع","order":120}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/features","en":"PMO features","ar":"مزايا مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
