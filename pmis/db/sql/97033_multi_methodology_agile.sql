-- 97033_multi_methodology_agile: multi-methodology delivery layer
-- (feat/multi-methodology-agile, stacked on feat/governance-tailoring-unification).
-- Additive over the live Waterfall core: MS1-MS10 stages, G2-G10 gates,
-- task_instances and WBS are untouched. Scrum/Kanban work lives in clean
-- agile_* tables with optional links to task_instances / pmo_wbs_nodes;
-- Hybrid keeps stage gates on top (Fix) with flexible sprint/Kanban scope
-- (Flex). Hierarchical defaults ride governance_scope_policies
-- (org | portfolio | program | project) extended with default_methodology
-- and methodology_config; settings_scoped structure is not modified.
-- Mirror: apps/api/prisma/migrations/97033_multi_methodology_agile/migration.sql
-- (kept byte-identical). Additive, SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- Project methodology columns (separate from project_type).
-- ---------------------------------------------------------------------------
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS delivery_methodology text
  NOT NULL DEFAULT 'waterfall'
  CHECK (delivery_methodology IN ('waterfall','scrum','kanban','hybrid'));
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS agile_board_config jsonb
  NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(agile_board_config) = 'object');
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS handover_mode text
  NOT NULL DEFAULT 'standard'
  CHECK (handover_mode IN ('standard','agile_release','hybrid_stage_gate'));
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS methodology_version integer
  NOT NULL DEFAULT 1 CHECK (methodology_version >= 1);
CREATE INDEX IF NOT EXISTS projects_delivery_methodology
  ON public.projects (delivery_methodology, status);

-- The governance carrier stamps (202612301320/321) apply after legacy
-- migrations in lib-migrate order, so the one policy table is created here
-- in its full governance shape when absent; the stamp then no-ops its
-- CREATE TABLE and the methodology columns below survive. The extended
-- governance doors are re-applied after the stamps by
-- 202612301322_multi_methodology_governance_doors.
CREATE TABLE IF NOT EXISTS public.governance_scope_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('org','portfolio','program','project')),
  scope_id uuid,
  project_board_mode text CHECK (project_board_mode IS NULL OR project_board_mode IN ('off','optional','required_by_tier')),
  ccb_mode text CHECK (ccb_mode IS NULL OR ccb_mode IN ('separate','project_board','authority_matrix_only')),
  fallback_authority text CHECK (fallback_authority IS NULL OR fallback_authority IN ('steering_committee','pmo','sponsor')),
  tier_rules jsonb CHECK (tier_rules IS NULL OR jsonb_typeof(tier_rules) = 'array'),
  escalation_policy jsonb CHECK (escalation_policy IS NULL OR jsonb_typeof(escalation_policy) = 'object'),
  auto_provision_board_on_tier boolean,
  hide_disabled_modules_in_ui boolean,
  allow_minor_changes_without_board boolean,
  minor_change_max_amount numeric CHECK (minor_change_max_amount IS NULL OR minor_change_max_amount >= 0),
  minor_change_max_days integer CHECK (minor_change_max_days IS NULL OR minor_change_max_days >= 0),
  prevent_silent_approval boolean,
  audit_reason_required boolean,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by uuid REFERENCES public.users (id),
  updated_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'org') = (scope_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS governance_scope_policies_scope
  ON public.governance_scope_policies (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE public.governance_scope_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.governance_scope_policies FORCE ROW LEVEL SECURITY;
DO $$ DECLARE roles text; BEGIN
  SELECT string_agg(rolname, ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_definer');
  IF roles IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS governance_scope_policies_definer ON public.governance_scope_policies';
    EXECUTE format('CREATE POLICY governance_scope_policies_definer ON public.governance_scope_policies FOR ALL TO %s USING (true) WITH CHECK (true)', roles);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.governance_scope_policies TO %s', roles);
  END IF;
END $$;
REVOKE ALL ON public.governance_scope_policies FROM PUBLIC;

-- Hierarchical methodology defaults on the one governance policy table.
ALTER TABLE public.governance_scope_policies ADD COLUMN IF NOT EXISTS default_methodology text
  CHECK (default_methodology IS NULL
         OR default_methodology IN ('waterfall','scrum','kanban','hybrid'));
ALTER TABLE public.governance_scope_policies ADD COLUMN IF NOT EXISTS methodology_config jsonb
  CHECK (methodology_config IS NULL OR jsonb_typeof(methodology_config) = 'object');

-- ---------------------------------------------------------------------------
-- Agile tables. FORCE RLS, definer-only access, least-privilege grants.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agile_sprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  goal text CHECK (goal IS NULL OR char_length(goal) <= 2000),
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','active','closed','cancelled')),
  starts_on date,
  ends_on date,
  capacity_points numeric NOT NULL DEFAULT 0 CHECK (capacity_points >= 0),
  committed_points numeric NOT NULL DEFAULT 0 CHECK (committed_points >= 0),
  completed_points numeric NOT NULL DEFAULT 0 CHECK (completed_points >= 0),
  velocity_points numeric CHECK (velocity_points IS NULL OR velocity_points >= 0),
  retro jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(retro) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS agile_sprints_project_status
  ON public.agile_sprints (project_id, status, starts_on);

CREATE TABLE IF NOT EXISTS public.agile_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  version_label text CHECK (version_label IS NULL OR char_length(version_label) <= 80),
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','ready','released','handed_over','cancelled')),
  target_date date,
  released_at timestamptz,
  handed_over_at timestamptz,
  handover_mode text NOT NULL DEFAULT 'agile_release'
    CHECK (handover_mode IN ('standard','agile_release','hybrid_stage_gate')),
  -- Direct links to the three live Handover/O&M layers, no parallel O&M table:
  -- the typed project handover record, the site link (sites.project_id),
  -- and the O&M workflow reference.
  handover_record_ref text CHECK (handover_record_ref IS NULL OR char_length(handover_record_ref) <= 300),
  site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  om_workflow_ref text CHECK (om_workflow_ref IS NULL OR char_length(om_workflow_ref) <= 300),
  governance_decision_ref text CHECK (governance_decision_ref IS NULL OR char_length(governance_decision_ref) <= 300),
  scope_change_percent numeric NOT NULL DEFAULT 0 CHECK (scope_change_percent >= 0),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agile_releases_project_status
  ON public.agile_releases (project_id, status, target_date);

CREATE TABLE IF NOT EXISTS public.agile_work_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  sprint_id uuid REFERENCES public.agile_sprints (id) ON DELETE SET NULL,
  release_id uuid REFERENCES public.agile_releases (id) ON DELETE SET NULL,
  parent_id uuid REFERENCES public.agile_work_items (id) ON DELETE SET NULL,
  task_instance_id uuid REFERENCES public.task_instances (id) ON DELETE SET NULL,
  wbs_node_id uuid REFERENCES public.pmo_wbs_nodes (id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'story'
    CHECK (kind IN ('epic','feature','story','task','bug','spike')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  description text CHECK (description IS NULL OR char_length(description) <= 10000),
  status text NOT NULL DEFAULT 'backlog'
    CHECK (status IN ('backlog','ready','in_progress','review','done','blocked','cancelled')),
  priority text NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('critical','high','medium','low')),
  story_points numeric CHECK (story_points IS NULL OR story_points >= 0),
  estimate_hours numeric CHECK (estimate_hours IS NULL OR estimate_hours >= 0),
  assignee_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reporter_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  board_column text NOT NULL DEFAULT 'backlog'
    CHECK (board_column IN ('backlog','ready','in_progress','review','done')),
  swimlane text CHECK (swimlane IS NULL OR char_length(swimlane) <= 80),
  service_class text NOT NULL DEFAULT 'standard'
    CHECK (service_class IN ('expedite','standard','fixed_date','intangible')),
  wip_override_reason text CHECK (wip_override_reason IS NULL OR char_length(wip_override_reason) <= 1000),
  rank numeric NOT NULL DEFAULT 0,
  due_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS agile_work_items_project_status
  ON public.agile_work_items (project_id, status, rank);
CREATE INDEX IF NOT EXISTS agile_work_items_sprint
  ON public.agile_work_items (sprint_id, status);
CREATE INDEX IF NOT EXISTS agile_work_items_due
  ON public.agile_work_items (due_at) WHERE due_at IS NOT NULL
    AND status NOT IN ('done','cancelled');

CREATE TABLE IF NOT EXISTS public.agile_work_item_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  work_item_id uuid NOT NULL REFERENCES public.agile_work_items (id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
  from_status text,
  to_status text,
  from_sprint_id uuid REFERENCES public.agile_sprints (id) ON DELETE SET NULL,
  to_sprint_id uuid REFERENCES public.agile_sprints (id) ON DELETE SET NULL,
  points_delta numeric NOT NULL DEFAULT 0,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agile_work_item_events_item_time
  ON public.agile_work_item_events (work_item_id, created_at);
CREATE INDEX IF NOT EXISTS agile_work_item_events_project_time
  ON public.agile_work_item_events (project_id, created_at);

CREATE TABLE IF NOT EXISTS public.project_methodology_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('product_owner','scrum_master','delivery_lead',
    'delivery_member','release_manager','agile_coach','rte',
    'kanban_flow_manager','stakeholder')),
  is_primary boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id, role)
);
CREATE UNIQUE INDEX IF NOT EXISTS project_methodology_roles_primary
  ON public.project_methodology_roles (project_id, role) WHERE is_primary;
CREATE INDEX IF NOT EXISTS project_methodology_roles_project
  ON public.project_methodology_roles (project_id, role);

DO $$ DECLARE t text; roles text; BEGIN
  SELECT string_agg(rolname, ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_definer');
  FOREACH t IN ARRAY ARRAY['agile_sprints','agile_releases','agile_work_items',
                           'agile_work_item_events','project_methodology_roles'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF roles IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)',
                     t || '_definer', t, roles);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %s', t, roles);
    END IF;
  END LOOP;
  -- Events are immutable history: no update/delete even for the definer door.
  IF roles IS NOT NULL THEN
    EXECUTE format('REVOKE UPDATE, DELETE ON public.agile_work_item_events FROM %s', roles);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Settings: every methodology key declared once, value stored, real screen,
-- real executor (methodology_effective_config / the agile doors).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_default_config()
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  -- grant-gate: immutable constant defaults, no data access.
  SELECT jsonb_build_object(
    'default_methodology', 'waterfall',
    'hide_irrelevant_tabs', true,
    'allow_switch_after_start', false,
    'scrum', jsonb_build_object('sprint_length_days', 14,
      'require_product_owner', true, 'require_scrum_master', true,
      'estimation_unit', 'story_points'),
    'kanban', jsonb_build_object(
      'wip_limits', jsonb_build_object('backlog', 0, 'ready', 10, 'in_progress', 5, 'review', 3),
      'wip_mode', 'warn',
      'swimlanes', jsonb_build_array('standard','expedite'),
      'service_classes', jsonb_build_array('expedite','standard','fixed_date','intangible'),
      'sla_hours', jsonb_build_object('expedite', 24, 'standard', 168,
        'fixed_date', 72, 'intangible', 336)),
    'hybrid', jsonb_build_object('stage_gates_enabled', true,
      'fix_flex_tolerance_percent', 10, 'escalation_authority', 'steering_committee'),
    'workflow_scheme', 'waterfall_ms',
    'required_roles', jsonb_build_array('product_owner','scrum_master'),
    'ai', jsonb_build_object('suggestions_enabled', false, 'provider', 'local',
      'human_in_the_loop', true),
    'version', 0)
$$;

INSERT INTO public.settings (key, value, description, updated_at)
SELECT 'methodology.' || k, v,
       'Multi-methodology (97033): ' || k || ', edited in Settings > Methodology & Agile.',
       now()
  FROM jsonb_each(public.methodology_default_config()) AS e(k, v)
 WHERE k <> 'version'
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source,
   updated_at, scopes, validation, editor, audit_policy, consumers)
SELECT 'methodology.' || k, 'pmo',
       CASE jsonb_typeof(v) WHEN 'boolean' THEN 'bool'
            WHEN 'number' THEN 'int' WHEN 'array' THEN 'array'
            WHEN 'object' THEN 'object' ELSE 'text' END,
       v, 'methodology_settings_save', '/admin/settings/pmo/methodology-agile',
       'Multi-methodology (97033): ' || k
         || '. Hierarchical value resolves Project > Program > Portfolio > Org '
         || 'through governance_scope_policies.methodology_config.',
       'settings registry multi-methodology (97033)', now(), ARRAY['global'],
       '{}'::jsonb,
       jsonb_build_object('control', 'json', 'section', 'pmo/methodology-agile',
         'label_en', 'Methodology: ' || k, 'label_ar', 'المنهجية: ' || k, 'order', 108),
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/pmo/methodology-agile","en":"Methodology and Agile settings","ar":"إعدادات المنهجية والأجايل"},{"surface":"api","route":"settings/methodology","en":"Methodology settings door","ar":"باب إعدادات المنهجية"}]'::jsonb
  FROM jsonb_each(public.methodology_default_config()) AS e(k, v)
 WHERE k <> 'version'
ON CONFLICT (key) DO NOTHING;

-- Governance doors extended in place: the same effective-config and policy
-- save now carry the methodology hierarchy fields (no second policy table,
-- no settings_scoped change).
CREATE OR REPLACE FUNCTION public.governance_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_programme uuid; v_portfolio uuid; v_budget numeric;
  org public.governance_scope_policies%ROWTYPE;
  pf public.governance_scope_policies%ROWTYPE;
  pg public.governance_scope_policies%ROWTYPE;
  pj public.governance_scope_policies%ROWTYPE;
  eff jsonb := '{}'::jsonb; src jsonb := '{}'::jsonb;
  f text; val jsonb; tier jsonb; board uuid;
BEGIN
  SELECT programme_id INTO v_programme FROM public.pmo_programme_projects WHERE project_id = p_project_id;
  SELECT portfolio_id INTO v_portfolio FROM public.pmo_portfolio_projects WHERE project_id = p_project_id;
  SELECT budget_amount INTO v_budget FROM public.pmo_programmes WHERE id = v_programme;
  SELECT * INTO org FROM public.governance_scope_policies WHERE scope_type = 'org';
  SELECT * INTO pf FROM public.governance_scope_policies WHERE scope_type = 'portfolio' AND scope_id = v_portfolio;
  SELECT * INTO pg FROM public.governance_scope_policies WHERE scope_type = 'program' AND scope_id = v_programme;
  SELECT * INTO pj FROM public.governance_scope_policies WHERE scope_type = 'project' AND scope_id = p_project_id;
  FOREACH f IN ARRAY ARRAY['project_board_mode','ccb_mode','fallback_authority','tier_rules',
    'escalation_policy','auto_provision_board_on_tier','hide_disabled_modules_in_ui',
    'allow_minor_changes_without_board','minor_change_max_amount','minor_change_max_days',
    'prevent_silent_approval','audit_reason_required',
    'default_methodology','methodology_config'] LOOP
    val := NULL;
    IF pj.id IS NOT NULL AND (to_jsonb(pj) -> f) IS NOT NULL AND (to_jsonb(pj) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(pj) -> f; src := src || jsonb_build_object(f, 'project');
    ELSIF pg.id IS NOT NULL AND (to_jsonb(pg) -> f) IS NOT NULL AND (to_jsonb(pg) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(pg) -> f; src := src || jsonb_build_object(f, 'program');
    ELSIF pf.id IS NOT NULL AND (to_jsonb(pf) -> f) IS NOT NULL AND (to_jsonb(pf) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(pf) -> f; src := src || jsonb_build_object(f, 'portfolio');
    ELSIF org.id IS NOT NULL AND (to_jsonb(org) -> f) IS NOT NULL AND (to_jsonb(org) -> f) <> 'null'::jsonb THEN
      val := to_jsonb(org) -> f; src := src || jsonb_build_object(f, 'org');
    END IF;
    eff := eff || jsonb_build_object(f, val);
  END LOOP;
  SELECT r INTO tier FROM jsonb_array_elements(coalesce(eff -> 'tier_rules', '[]'::jsonb)) r
   WHERE (r ->> 'min_budget' IS NULL OR v_budget IS NULL OR v_budget >= (r ->> 'min_budget')::numeric)
     AND (r ->> 'max_budget' IS NULL OR v_budget IS NULL OR v_budget <= (r ->> 'max_budget')::numeric)
   ORDER BY coalesce((r ->> 'min_budget')::numeric, 0) DESC LIMIT 1;
  IF tier IS NOT NULL AND tier ->> 'ccb_mode_override' IS NOT NULL THEN
    eff := eff || jsonb_build_object('ccb_mode', tier -> 'ccb_mode_override');
    src := src || jsonb_build_object('ccb_mode', 'tier_rule');
  END IF;
  SELECT id INTO board FROM public.steering_committees
   WHERE scope_kind = 'project' AND project_id = p_project_id AND enabled
   ORDER BY created_at LIMIT 1;
  RETURN eff || jsonb_build_object(
    'project_id', p_project_id, 'programme_id', v_programme, 'portfolio_id', v_portfolio,
    'budget_amount', v_budget, 'tier', tier,
    'effective_ccb_board_id', CASE WHEN eff ->> 'ccb_mode' = 'project_board' THEN board END,
    'project_board_id', board, 'source_map', src);
END $$;

CREATE OR REPLACE FUNCTION public.governance_policy_save(
  p_scope_type text, p_scope_id uuid, p_policy jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.governance_scope_policies%ROWTYPE; r jsonb; ch uuid;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope_type NOT IN ('org','portfolio','program','project') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'unknown scope_type'));
  END IF;
  SELECT * INTO cur FROM public.governance_scope_policies
   WHERE scope_type = p_scope_type AND scope_id IS NOT DISTINCT FROM p_scope_id FOR UPDATE;
  IF FOUND AND p_version IS NOT NULL AND p_version <> cur.version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  INSERT INTO public.governance_scope_policies AS g
    (scope_type, scope_id, project_board_mode, ccb_mode, fallback_authority,
     tier_rules, escalation_policy, auto_provision_board_on_tier,
     hide_disabled_modules_in_ui, allow_minor_changes_without_board,
     minor_change_max_amount, minor_change_max_days, prevent_silent_approval,
     audit_reason_required, default_methodology, methodology_config,
     updated_by, updated_reason)
  VALUES (p_scope_type, p_scope_id,
     p_policy ->> 'project_board_mode', p_policy ->> 'ccb_mode',
     p_policy ->> 'fallback_authority', p_policy -> 'tier_rules',
     p_policy -> 'escalation_policy',
     (p_policy ->> 'auto_provision_board_on_tier')::boolean,
     (p_policy ->> 'hide_disabled_modules_in_ui')::boolean,
     (p_policy ->> 'allow_minor_changes_without_board')::boolean,
     (p_policy ->> 'minor_change_max_amount')::numeric,
     (p_policy ->> 'minor_change_max_days')::int,
     (p_policy ->> 'prevent_silent_approval')::boolean,
     (p_policy ->> 'audit_reason_required')::boolean,
     nullif(p_policy ->> 'default_methodology', ''),
     CASE WHEN p_policy ? 'methodology_config' THEN p_policy -> 'methodology_config' END,
     a, btrim(p_reason))
  ON CONFLICT (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET
     project_board_mode = EXCLUDED.project_board_mode,
     ccb_mode = EXCLUDED.ccb_mode,
     fallback_authority = EXCLUDED.fallback_authority,
     tier_rules = EXCLUDED.tier_rules,
     escalation_policy = EXCLUDED.escalation_policy,
     auto_provision_board_on_tier = EXCLUDED.auto_provision_board_on_tier,
     hide_disabled_modules_in_ui = EXCLUDED.hide_disabled_modules_in_ui,
     allow_minor_changes_without_board = EXCLUDED.allow_minor_changes_without_board,
     minor_change_max_amount = EXCLUDED.minor_change_max_amount,
     minor_change_max_days = EXCLUDED.minor_change_max_days,
     prevent_silent_approval = EXCLUDED.prevent_silent_approval,
     audit_reason_required = EXCLUDED.audit_reason_required,
     default_methodology = CASE WHEN p_policy ? 'default_methodology'
       THEN EXCLUDED.default_methodology ELSE g.default_methodology END,
     methodology_config = CASE WHEN p_policy ? 'methodology_config'
       THEN EXCLUDED.methodology_config ELSE g.methodology_config END,
     version = g.version + 1, updated_by = a,
     updated_reason = btrim(p_reason), updated_at = now()
  RETURNING to_jsonb(g) INTO r;
  IF p_scope_type = 'org' THEN
    UPDATE public.settings SET value = to_jsonb(coalesce(r ->> 'project_board_mode', 'off') <> 'off'),
           updated_at = now() WHERE key = 'governance.project_board_enabled';
    UPDATE public.settings SET value = to_jsonb(coalesce(r ->> 'project_board_mode', 'off') = 'required_by_tier'),
           updated_at = now() WHERE key = 'governance.project_board_required_for_high_value';
    UPDATE public.settings SET value = coalesce(r #> '{escalation_policy,policy}', '"parent_steering"'::jsonb),
           updated_at = now() WHERE key = 'governance.project_board_default_escalation_policy';
  END IF;
  PERFORM public.log_audit_write('governance_policy_save', 'governance_scope_policy',
    coalesce(p_scope_id::text, 'org'), coalesce(to_jsonb(cur), '{}'::jsonb), r, btrim(p_reason));
  PERFORM public.automation_emit_event('governance', 'governance.policy_updated',
    jsonb_build_object('scope_type', p_scope_type, 'scope_id', p_scope_id,
                       'version', (r ->> 'version')::int),
    'governance.policy_updated:' || p_scope_type || ':' || coalesce(p_scope_id::text, 'org')
      || ':' || (r ->> 'version'));
  FOR ch IN SELECT id FROM public.pmo_change_requests
             WHERE status IN ('submitted','under_review')
               AND (p_scope_type = 'org'
                    OR (p_scope_type = 'project' AND project_id = p_scope_id)
                    OR (p_scope_type = 'program' AND programme_id = p_scope_id)
                    OR (p_scope_type = 'portfolio' AND portfolio_id = p_scope_id))
  LOOP
    PERFORM public.resolve_change_authority(ch);
  END LOOP;
  RETURN r || jsonb_build_object('inherited', false);
END $$;

-- ---------------------------------------------------------------------------
-- Methodology doors. Every write: signed-in actor, project visibility,
-- reason required, If-Match version, audit row, automation outbox event.
-- ---------------------------------------------------------------------------
-- Internal read for the methodology doors: project-visible callers must not
-- need the settings permission to read their effective config. Only the
-- definer owner may execute it; the settings door below keeps its check.
CREATE OR REPLACE FUNCTION public.methodology_settings_read()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; org public.governance_scope_policies%ROWTYPE; k text; v jsonb;
BEGIN
  cfg := public.methodology_default_config();
  FOR k, v IN SELECT substring(key FROM 13), value FROM public.settings
               WHERE key LIKE 'methodology.%' LOOP
    cfg := cfg || jsonb_build_object(k, v);
  END LOOP;
  SELECT * INTO org FROM public.governance_scope_policies WHERE scope_type = 'org';
  IF org.id IS NOT NULL THEN
    IF org.default_methodology IS NOT NULL THEN
      cfg := cfg || jsonb_build_object('default_methodology', org.default_methodology);
    END IF;
    IF org.methodology_config IS NOT NULL THEN
      cfg := cfg || org.methodology_config;
    END IF;
    cfg := cfg || jsonb_build_object('version', org.version);
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.methodology_settings_get()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL OR NOT (public.app_can('settings', 'view') OR public.app_can('settings', 'edit')) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.methodology_settings_read();
END $$;

-- Recursive merge so a partial project/board config (e.g. only
-- kanban.wip_limits.in_progress from initiation) never drops the org
-- swimlanes, service classes, SLA hours or scrum requirements.
CREATE OR REPLACE FUNCTION public.methodology_config_merge(base_cfg jsonb, overlay_cfg jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE k text; v jsonb; merged jsonb := coalesce(base_cfg, '{}'::jsonb);
BEGIN
  IF overlay_cfg IS NULL OR jsonb_typeof(overlay_cfg) <> 'object' THEN RETURN merged; END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(overlay_cfg) LOOP
    IF jsonb_typeof(v) = 'object' AND jsonb_typeof(merged -> k) = 'object' THEN
      merged := merged || jsonb_build_object(k, public.methodology_config_merge(merged -> k, v));
    ELSE
      merged := merged || jsonb_build_object(k, v);
    END IF;
  END LOOP;
  RETURN merged;
END $$;

CREATE OR REPLACE FUNCTION public.methodology_settings_save(
  p_body jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); org public.governance_scope_policies%ROWTYPE;
  cfg jsonb; k text; v jsonb; before jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_body ->> 'default_methodology', 'waterfall')
       NOT IN ('waterfall','scrum','kanban','hybrid')
     OR coalesce(p_body #>> '{kanban,wip_mode}', 'warn') NOT IN ('warn','block')
     OR coalesce((p_body #>> '{scrum,sprint_length_days}')::int, 14) NOT BETWEEN 1 AND 60
     OR coalesce((p_body #>> '{hybrid,fix_flex_tolerance_percent}')::numeric, 10)
          NOT BETWEEN 0 AND 100 THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'methodology settings out of range'));
  END IF;
  before := public.methodology_settings_read();
  cfg := (public.methodology_default_config() - 'version') || (p_body - 'version' - 'reason');
  cfg := cfg || jsonb_build_object('workflow_scheme',
    CASE coalesce(cfg ->> 'default_methodology', 'waterfall')
      WHEN 'waterfall' THEN 'waterfall_ms'
      WHEN 'hybrid' THEN 'hybrid_stage_gate'
      ELSE coalesce(cfg ->> 'default_methodology', 'waterfall') END);
  SELECT * INTO org FROM public.governance_scope_policies
   WHERE scope_type = 'org' FOR UPDATE;
  IF org.id IS NOT NULL AND p_version IS NOT NULL AND p_version <> org.version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(cfg) LOOP
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('methodology.' || k, v,
      'Multi-methodology (97033): ' || k || ', edited in Settings > Methodology & Agile.',
      now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END LOOP;
  INSERT INTO public.governance_scope_policies AS g
    (scope_type, scope_id, default_methodology, methodology_config,
     updated_by, updated_reason)
  VALUES ('org', NULL, cfg ->> 'default_methodology', cfg, a, btrim(p_reason))
  ON CONFLICT (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET default_methodology = EXCLUDED.default_methodology,
    methodology_config = EXCLUDED.methodology_config,
    version = g.version + 1, updated_by = a,
    updated_reason = btrim(p_reason), updated_at = now()
  RETURNING * INTO org;
  PERFORM public.log_audit_write('methodology_settings_save', 'settings',
    'methodology', before, cfg, btrim(p_reason));
  PERFORM public.automation_emit_event('methodology', 'methodology.settings_updated',
    jsonb_build_object('version', org.version),
    'methodology.settings_updated:' || org.version::text);
  RETURN cfg || jsonb_build_object('version', org.version);
END $$;

CREATE OR REPLACE FUNCTION public.methodology_effective_config(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.projects%ROWTYPE; gov jsonb; cfg jsonb; roles jsonb;
  meth text; tabs jsonb; missing jsonb; handover jsonb;
BEGIN
  IF public.app_actor() IS NULL
     OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO p FROM public.projects WHERE id = p_project_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  gov := public.governance_effective_config(p_project_id);
  cfg := public.methodology_settings_read();
  IF gov -> 'methodology_config' IS NOT NULL
     AND jsonb_typeof(gov -> 'methodology_config') = 'object' THEN
    cfg := public.methodology_config_merge(cfg, gov -> 'methodology_config');
  END IF;
  cfg := public.methodology_config_merge(cfg, coalesce(p.agile_board_config, '{}'::jsonb));
  meth := p.delivery_methodology;
  SELECT coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object(
      'display_name', u.display_name, 'employee_id', u.employee_id)
      ORDER BY r.role, r.is_primary DESC), '[]'::jsonb)
    INTO roles FROM public.project_methodology_roles r
    LEFT JOIN public.users u ON u.id = r.user_id WHERE r.project_id = p.id;
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO missing
    FROM jsonb_array_elements_text(coalesce(cfg -> 'required_roles', '[]'::jsonb)) x
   WHERE meth IN ('scrum','hybrid')
     AND NOT EXISTS (SELECT 1 FROM public.project_methodology_roles r
                      WHERE r.project_id = p.id AND r.role = x);
  IF meth IN ('scrum','hybrid')
     AND coalesce((cfg #>> '{scrum,require_product_owner}')::boolean, true)
     AND NOT (missing @> '"product_owner"'::jsonb)
     AND NOT EXISTS (SELECT 1 FROM public.project_methodology_roles r
                      WHERE r.project_id = p.id AND r.role = 'product_owner') THEN
    missing := missing || '"product_owner"'::jsonb;
  END IF;
  IF meth IN ('scrum','hybrid')
     AND coalesce((cfg #>> '{scrum,require_scrum_master}')::boolean, true)
     AND NOT (missing @> '"scrum_master"'::jsonb)
     AND NOT EXISTS (SELECT 1 FROM public.project_methodology_roles r
                      WHERE r.project_id = p.id AND r.role = 'scrum_master') THEN
    missing := missing || '"scrum_master"'::jsonb;
  END IF;
  tabs := CASE meth
    WHEN 'waterfall' THEN '["stages","wbs","tasks"]'::jsonb
    WHEN 'scrum' THEN '["backlog","sprints","board","releases","agile_metrics"]'::jsonb
    WHEN 'kanban' THEN '["backlog","board","releases","agile_metrics"]'::jsonb
    ELSE '["stages","backlog","sprints","board","releases","agile_metrics"]'::jsonb END;
  IF NOT coalesce((cfg ->> 'hide_irrelevant_tabs')::boolean, true) THEN
    tabs := '["stages","wbs","tasks","backlog","sprints","board","releases","agile_metrics"]'::jsonb;
  END IF;
  SELECT jsonb_build_object(
      'mode', p.handover_mode,
      'open_releases', count(*) FILTER (WHERE status IN ('planned','ready')),
      'handed_over_releases', count(*) FILTER (WHERE status = 'handed_over'),
      'latest_status', (SELECT status FROM public.agile_releases
                         WHERE project_id = p.id ORDER BY updated_at DESC LIMIT 1))
    INTO handover FROM public.agile_releases WHERE project_id = p.id;
  RETURN jsonb_build_object(
    'project_id', p.id, 'code', p.code,
    'delivery_methodology', meth,
    'inherited_default_methodology',
      coalesce(gov ->> 'default_methodology', cfg ->> 'default_methodology', 'waterfall'),
    'methodology_source', coalesce(gov #>> '{source_map,default_methodology}', 'org'),
    'agile_board_config', p.agile_board_config,
    'handover_mode', p.handover_mode,
    'handover', handover,
    'version', p.methodology_version,
    'config', cfg,
    'roles', roles,
    'missing_required_roles', missing,
    'visible_tabs', tabs,
    'governance', gov);
END $$;

CREATE OR REPLACE FUNCTION public.methodology_project_save(
  p_project_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.projects%ROWTYPE; cfg jsonb;
  new_meth text; started boolean;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO p FROM public.projects WHERE id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> p.methodology_version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  new_meth := coalesce(nullif(p_patch ->> 'delivery_methodology', ''), p.delivery_methodology);
  IF new_meth NOT IN ('waterfall','scrum','kanban','hybrid') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'unknown delivery_methodology'));
  END IF;
  cfg := public.methodology_settings_read();
  started := p.status IN ('active','on_hold','complete')
    OR EXISTS (SELECT 1 FROM public.agile_work_items WHERE project_id = p.id)
    OR EXISTS (SELECT 1 FROM public.agile_sprints WHERE project_id = p.id);
  IF new_meth <> p.delivery_methodology AND started
     AND NOT coalesce((cfg ->> 'allow_switch_after_start')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'methodology switch after start is disabled in settings'));
  END IF;
  UPDATE public.projects SET
    delivery_methodology = new_meth,
    agile_board_config = CASE WHEN p_patch ? 'agile_board_config'
      THEN p_patch -> 'agile_board_config' ELSE agile_board_config END,
    handover_mode = coalesce(nullif(p_patch ->> 'handover_mode', ''), handover_mode),
    methodology_version = methodology_version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  PERFORM public.log_audit_write('methodology_project_save', 'project', p.id::text,
    jsonb_build_object('delivery_methodology', new_meth), to_jsonb(p), btrim(p_reason));
  PERFORM public.automation_emit_event('methodology', 'methodology.project_updated',
    jsonb_build_object('project_id', p.id, 'delivery_methodology', p.delivery_methodology,
      'version', p.methodology_version),
    'methodology.project_updated:' || p.id::text || ':' || p.methodology_version::text);
  RETURN public.methodology_effective_config(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.agile_work_item_save(
  p_project_id uuid, p_item_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.agile_work_items%ROWTYPE;
  r public.agile_work_items%ROWTYPE; eff jsonb; lim int; cnt int; mode text;
  new_status text; new_column text;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_item_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agile_work_items
     WHERE id = p_item_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  new_status := coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'backlog');
  new_column := coalesce(nullif(p_patch ->> 'board_column', ''),
    CASE WHEN new_status IN ('blocked','cancelled') THEN coalesce(cur.board_column, 'backlog')
         ELSE new_status END);
  -- Kanban WIP: warn or block per effective config; a hard block is lifted
  -- only by an explicit override reason recorded on the item.
  eff := public.methodology_effective_config(p_project_id);
  IF nullif(p_patch ->> 'swimlane', '') IS NOT NULL
     AND NOT (eff #> '{config,kanban,swimlanes}' @> jsonb_build_array(p_patch ->> 'swimlane')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'swimlane is not in the configured kanban swimlanes'));
  END IF;
  IF NOT (eff #> '{config,kanban,service_classes}'
          @> jsonb_build_array(coalesce(nullif(p_patch ->> 'service_class', ''),
                                         cur.service_class, 'standard'))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'service_class is not in the configured kanban service classes'));
  END IF;
  IF coalesce(eff #>> '{config,scrum,estimation_unit}', 'story_points') = 'hours'
     AND (p_patch ->> 'story_points') IS NOT NULL
     AND coalesce((p_patch ->> 'estimate_hours')::numeric, cur.estimate_hours) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'estimation_unit is hours; estimate_hours is required'));
  END IF;
  IF coalesce(eff #>> '{config,scrum,estimation_unit}', 'story_points') = 'story_points'
     AND (p_patch ->> 'estimate_hours') IS NOT NULL
     AND coalesce((p_patch ->> 'story_points')::numeric, cur.story_points) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'estimation_unit is story_points; story_points is required'));
  END IF;
  lim := coalesce((eff #>> ARRAY['config','kanban','wip_limits', new_column])::int, 0);
  mode := coalesce(eff #>> '{config,kanban,wip_mode}', 'warn');
  IF lim > 0 AND new_column IN ('ready','in_progress','review')
     AND (cur.id IS NULL OR cur.board_column IS DISTINCT FROM new_column) THEN
    SELECT count(*) INTO cnt FROM public.agile_work_items
     WHERE project_id = p_project_id AND board_column = new_column
       AND status NOT IN ('done','cancelled') AND id IS DISTINCT FROM p_item_id;
    IF cnt >= lim AND mode = 'block'
       AND coalesce(nullif(btrim(coalesce(p_patch ->> 'wip_override_reason', '')), ''),
                    cur.wip_override_reason) IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'kanban WIP limit reached for column ' || new_column,
        'wip_limit', lim, 'wip_count', cnt));
    END IF;
    IF cnt >= lim AND mode = 'warn' THEN
      PERFORM public.automation_emit_event('methodology', 'methodology.wip_exceeded',
        jsonb_build_object('project_id', p_project_id, 'column', new_column,
          'wip_limit', lim, 'wip_count', cnt),
        'methodology.wip_exceeded:' || p_project_id::text || ':' || new_column
          || ':' || cnt::text);
    END IF;
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.agile_work_items
      (project_id, sprint_id, release_id, parent_id, task_instance_id, wbs_node_id,
       kind, title, description, status, priority, story_points, estimate_hours,
       assignee_id, reporter_id, board_column, swimlane, service_class,
       wip_override_reason, rank, due_at, created_by)
    VALUES (p_project_id,
      nullif(p_patch ->> 'sprint_id', '')::uuid,
      nullif(p_patch ->> 'release_id', '')::uuid,
      nullif(p_patch ->> 'parent_id', '')::uuid,
      nullif(p_patch ->> 'task_instance_id', '')::uuid,
      nullif(p_patch ->> 'wbs_node_id', '')::uuid,
      coalesce(nullif(p_patch ->> 'kind', ''), 'story'),
      btrim(p_patch ->> 'title'), p_patch ->> 'description',
      new_status, coalesce(nullif(p_patch ->> 'priority', ''), 'medium'),
      (p_patch ->> 'story_points')::numeric, (p_patch ->> 'estimate_hours')::numeric,
      nullif(p_patch ->> 'assignee_id', '')::uuid,
      coalesce(nullif(p_patch ->> 'reporter_id', '')::uuid, a),
      new_column, p_patch ->> 'swimlane',
      coalesce(nullif(p_patch ->> 'service_class', ''), 'standard'),
      nullif(p_patch ->> 'wip_override_reason', ''),
      coalesce((p_patch ->> 'rank')::numeric, 0),
      coalesce(nullif(p_patch ->> 'due_at', '')::timestamptz,
        now() + make_interval(hours => coalesce(
          (eff #>> ARRAY['config','kanban','sla_hours',
             coalesce(nullif(p_patch ->> 'service_class', ''), 'standard')])::int, 168))), a)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agile_work_items SET
      sprint_id = CASE WHEN p_patch ? 'sprint_id'
        THEN nullif(p_patch ->> 'sprint_id', '')::uuid ELSE sprint_id END,
      release_id = CASE WHEN p_patch ? 'release_id'
        THEN nullif(p_patch ->> 'release_id', '')::uuid ELSE release_id END,
      parent_id = CASE WHEN p_patch ? 'parent_id'
        THEN nullif(p_patch ->> 'parent_id', '')::uuid ELSE parent_id END,
      task_instance_id = CASE WHEN p_patch ? 'task_instance_id'
        THEN nullif(p_patch ->> 'task_instance_id', '')::uuid ELSE task_instance_id END,
      wbs_node_id = CASE WHEN p_patch ? 'wbs_node_id'
        THEN nullif(p_patch ->> 'wbs_node_id', '')::uuid ELSE wbs_node_id END,
      kind = coalesce(nullif(p_patch ->> 'kind', ''), kind),
      title = coalesce(nullif(btrim(coalesce(p_patch ->> 'title', '')), ''), title),
      description = CASE WHEN p_patch ? 'description'
        THEN p_patch ->> 'description' ELSE description END,
      status = new_status,
      priority = coalesce(nullif(p_patch ->> 'priority', ''), priority),
      story_points = CASE WHEN p_patch ? 'story_points'
        THEN (p_patch ->> 'story_points')::numeric ELSE story_points END,
      estimate_hours = CASE WHEN p_patch ? 'estimate_hours'
        THEN (p_patch ->> 'estimate_hours')::numeric ELSE estimate_hours END,
      assignee_id = CASE WHEN p_patch ? 'assignee_id'
        THEN nullif(p_patch ->> 'assignee_id', '')::uuid ELSE assignee_id END,
      board_column = new_column,
      swimlane = CASE WHEN p_patch ? 'swimlane' THEN p_patch ->> 'swimlane' ELSE swimlane END,
      service_class = coalesce(nullif(p_patch ->> 'service_class', ''), service_class),
      wip_override_reason = CASE WHEN p_patch ? 'wip_override_reason'
        THEN nullif(p_patch ->> 'wip_override_reason', '') ELSE wip_override_reason END,
      rank = coalesce((p_patch ->> 'rank')::numeric, rank),
      due_at = CASE WHEN p_patch ? 'due_at'
        THEN nullif(p_patch ->> 'due_at', '')::timestamptz ELSE due_at END,
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('agile_work_item_save', 'agile_work_item', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_save(
  p_project_id uuid, p_sprint_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.agile_sprints%ROWTYPE;
  r public.agile_sprints%ROWTYPE; committed numeric; completed numeric;
  rolled int; nxt uuid; eff jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_sprint_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agile_sprints
     WHERE id = p_sprint_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.agile_sprints
      (project_id, name, goal, status, starts_on, ends_on, capacity_points, created_by)
    VALUES (p_project_id, btrim(p_patch ->> 'name'), p_patch ->> 'goal',
      coalesce(nullif(p_patch ->> 'status', ''), 'planned'),
      nullif(p_patch ->> 'starts_on', '')::date,
      coalesce(nullif(p_patch ->> 'ends_on', '')::date,
        nullif(p_patch ->> 'starts_on', '')::date
          + (coalesce((public.methodology_effective_config(p_project_id)
               #>> '{config,scrum,sprint_length_days}')::int, 14) - 1)),
      coalesce((p_patch ->> 'capacity_points')::numeric, 0), a)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agile_sprints SET
      name = coalesce(nullif(btrim(coalesce(p_patch ->> 'name', '')), ''), name),
      goal = CASE WHEN p_patch ? 'goal' THEN p_patch ->> 'goal' ELSE goal END,
      status = coalesce(nullif(p_patch ->> 'status', ''), status),
      starts_on = CASE WHEN p_patch ? 'starts_on'
        THEN nullif(p_patch ->> 'starts_on', '')::date ELSE starts_on END,
      ends_on = CASE WHEN p_patch ? 'ends_on'
        THEN nullif(p_patch ->> 'ends_on', '')::date ELSE ends_on END,
      capacity_points = coalesce((p_patch ->> 'capacity_points')::numeric, capacity_points),
      retro = CASE WHEN p_patch ? 'retro' THEN p_patch -> 'retro' ELSE retro END,
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  -- Sprint close: velocity snapshot, incomplete rollover, retro draft.
  IF r.status = 'closed' AND coalesce(cur.status, 'planned') <> 'closed' THEN
    SELECT coalesce(sum(story_points), 0),
           coalesce(sum(story_points) FILTER (WHERE status = 'done'), 0)
      INTO committed, completed FROM public.agile_work_items WHERE sprint_id = r.id;
    nxt := nullif(p_patch ->> 'next_sprint_id', '')::uuid;
    UPDATE public.agile_work_items
       SET sprint_id = nxt, status = CASE WHEN status = 'done' THEN status ELSE 'ready' END,
           board_column = CASE WHEN status = 'done' THEN board_column ELSE 'ready' END,
           version = version + 1, updated_at = now()
     WHERE sprint_id = r.id AND status NOT IN ('done','cancelled');
    GET DIAGNOSTICS rolled = ROW_COUNT;
    UPDATE public.agile_sprints SET committed_points = committed,
      completed_points = completed, velocity_points = completed, closed_at = now(),
      retro = CASE WHEN retro = '{}'::jsonb THEN jsonb_build_object(
        'went_well', '[]'::jsonb, 'improve', '[]'::jsonb, 'actions', '[]'::jsonb,
        'draft_from', jsonb_build_object('committed_points', committed,
          'completed_points', completed, 'rolled_over_items', rolled))
        ELSE retro END,
      updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    PERFORM public.automation_emit_event('methodology', 'methodology.sprint_closed',
      jsonb_build_object('project_id', p_project_id, 'sprint_id', r.id,
        'committed_points', committed, 'completed_points', completed,
        'velocity_points', completed, 'rolled_over_items', rolled),
      'methodology.sprint_closed:' || r.id::text);
  END IF;
  PERFORM public.log_audit_write('agile_sprint_save', 'agile_sprint', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.agile_release_save(
  p_project_id uuid, p_release_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.agile_releases%ROWTYPE;
  r public.agile_releases%ROWTYPE; eff jsonb; tol numeric; scope_pct numeric;
  meth text; gov_ref text;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_release_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agile_releases
     WHERE id = p_release_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  eff := public.methodology_effective_config(p_project_id);
  meth := eff ->> 'delivery_methodology';
  tol := coalesce((eff #>> '{config,hybrid,fix_flex_tolerance_percent}')::numeric, 10);
  scope_pct := coalesce((p_patch ->> 'scope_change_percent')::numeric,
                        cur.scope_change_percent, 0);
  gov_ref := coalesce(nullif(p_patch ->> 'governance_decision_ref', ''),
                      cur.governance_decision_ref);
  -- Hybrid Fix/Flex: scope change beyond tolerance needs a governance
  -- Stage Gate / CCB decision reference before the release can be ready.
  IF meth = 'hybrid'
     AND coalesce((eff #>> '{config,hybrid,stage_gates_enabled}')::boolean, true)
     AND coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'planned')
       IN ('ready','released','handed_over')
     AND scope_pct > tol AND gov_ref IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'hybrid Fix/Flex tolerance exceeded; governance decision required',
      'scope_change_percent', scope_pct, 'tolerance_percent', tol,
      'escalation_authority',
        coalesce(eff #>> '{config,hybrid,escalation_authority}', 'steering_committee')));
  END IF;
  IF coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'planned') = 'handed_over'
     AND coalesce(nullif(p_patch ->> 'handover_record_ref', ''), cur.handover_record_ref) IS NULL
     AND coalesce(nullif(p_patch ->> 'site_id', '')::uuid, cur.site_id) IS NULL
     AND coalesce(nullif(p_patch ->> 'om_workflow_ref', ''), cur.om_workflow_ref) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'handed_over requires a handover record, site, or O&M workflow link'));
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.agile_releases
      (project_id, name, version_label, status, target_date, handover_mode,
       handover_record_ref, site_id, om_workflow_ref, governance_decision_ref,
       scope_change_percent, created_by)
    VALUES (p_project_id, btrim(p_patch ->> 'name'), p_patch ->> 'version_label',
      coalesce(nullif(p_patch ->> 'status', ''), 'planned'),
      nullif(p_patch ->> 'target_date', '')::date,
      coalesce(nullif(p_patch ->> 'handover_mode', ''), 'agile_release'),
      nullif(p_patch ->> 'handover_record_ref', ''),
      nullif(p_patch ->> 'site_id', '')::uuid,
      nullif(p_patch ->> 'om_workflow_ref', ''), gov_ref, scope_pct, a)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agile_releases SET
      name = coalesce(nullif(btrim(coalesce(p_patch ->> 'name', '')), ''), name),
      version_label = CASE WHEN p_patch ? 'version_label'
        THEN p_patch ->> 'version_label' ELSE version_label END,
      status = coalesce(nullif(p_patch ->> 'status', ''), status),
      target_date = CASE WHEN p_patch ? 'target_date'
        THEN nullif(p_patch ->> 'target_date', '')::date ELSE target_date END,
      handover_mode = coalesce(nullif(p_patch ->> 'handover_mode', ''), handover_mode),
      handover_record_ref = CASE WHEN p_patch ? 'handover_record_ref'
        THEN nullif(p_patch ->> 'handover_record_ref', '') ELSE handover_record_ref END,
      site_id = CASE WHEN p_patch ? 'site_id'
        THEN nullif(p_patch ->> 'site_id', '')::uuid ELSE site_id END,
      om_workflow_ref = CASE WHEN p_patch ? 'om_workflow_ref'
        THEN nullif(p_patch ->> 'om_workflow_ref', '') ELSE om_workflow_ref END,
      governance_decision_ref = gov_ref,
      scope_change_percent = scope_pct,
      released_at = CASE WHEN coalesce(nullif(p_patch ->> 'status', ''), status) = 'released'
        THEN coalesce(released_at, now()) ELSE released_at END,
      handed_over_at = CASE WHEN coalesce(nullif(p_patch ->> 'status', ''), status) = 'handed_over'
        THEN coalesce(handed_over_at, now()) ELSE handed_over_at END,
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  IF r.status IS DISTINCT FROM cur.status THEN
    PERFORM public.automation_emit_event('methodology', 'methodology.release_' || r.status,
      jsonb_build_object('project_id', p_project_id, 'release_id', r.id,
        'status', r.status, 'handover_record_ref', r.handover_record_ref,
        'site_id', r.site_id, 'om_workflow_ref', r.om_workflow_ref),
      'methodology.release:' || r.id::text || ':' || r.status || ':' || r.version::text);
  END IF;
  PERFORM public.log_audit_write('agile_release_save', 'agile_release', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.project_methodology_role_save(
  p_project_id uuid, p_role_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.project_methodology_roles%ROWTYPE;
  r public.project_methodology_roles%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_role_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.project_methodology_roles
     WHERE id = p_role_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  IF coalesce((p_patch ->> 'is_primary')::boolean, cur.is_primary, false) THEN
    UPDATE public.project_methodology_roles SET is_primary = false, updated_at = now()
     WHERE project_id = p_project_id
       AND role = coalesce(nullif(p_patch ->> 'role', ''), cur.role)
       AND id IS DISTINCT FROM p_role_id AND is_primary;
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.project_methodology_roles
      (project_id, user_id, role, is_primary, created_by)
    VALUES (p_project_id, (p_patch ->> 'user_id')::uuid, p_patch ->> 'role',
      coalesce((p_patch ->> 'is_primary')::boolean, false), a)
    ON CONFLICT (project_id, user_id, role) DO UPDATE
      SET is_primary = EXCLUDED.is_primary, version = project_methodology_roles.version + 1,
          updated_at = now()
    RETURNING * INTO r;
  ELSE
    UPDATE public.project_methodology_roles SET
      user_id = coalesce(nullif(p_patch ->> 'user_id', '')::uuid, user_id),
      role = coalesce(nullif(p_patch ->> 'role', ''), role),
      is_primary = coalesce((p_patch ->> 'is_primary')::boolean, is_primary),
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('project_methodology_role_save',
    'project_methodology_role', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.project_methodology_role_remove(
  p_project_id uuid, p_role_id uuid, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.project_methodology_roles%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.project_methodology_roles
   WHERE id = p_role_id AND project_id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  DELETE FROM public.project_methodology_roles WHERE id = cur.id;
  PERFORM public.log_audit_write('project_methodology_role_remove',
    'project_methodology_role', cur.id::text, to_jsonb(cur), '{}'::jsonb, btrim(p_reason));
  RETURN jsonb_build_object('removed', true, 'id', cur.id);
END $$;

CREATE OR REPLACE FUNCTION public.agile_board(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff jsonb; items jsonb; sprints jsonb; releases jsonb; metrics jsonb; sites jsonb;
  violations jsonb; burndown jsonb; cfd jsonb; active_sprint uuid;
BEGIN
  eff := public.methodology_effective_config(p_project_id);
  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.board_column, i.rank, i.created_at),
           '[]'::jsonb)
    INTO items FROM public.agile_work_items i WHERE i.project_id = p_project_id;
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.starts_on NULLS LAST, s.created_at),
           '[]'::jsonb)
    INTO sprints FROM public.agile_sprints s WHERE s.project_id = p_project_id;
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.target_date NULLS LAST, r.created_at),
           '[]'::jsonb)
    INTO releases FROM public.agile_releases r WHERE r.project_id = p_project_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'site_code', s.site_code,
      'name', s.name, 'name_ar', s.name_ar) ORDER BY s.site_code), '[]'::jsonb)
    INTO sites FROM public.sites s WHERE s.project_id = p_project_id;
  SELECT id INTO active_sprint FROM public.agile_sprints
   WHERE project_id = p_project_id AND status = 'active'
   ORDER BY starts_on NULLS LAST, created_at LIMIT 1;
  SELECT jsonb_build_object(
      'total_items', count(*),
      'done_items', count(*) FILTER (WHERE status = 'done'),
      'blocked_items', count(*) FILTER (WHERE status = 'blocked'),
      'total_points', coalesce(sum(story_points), 0),
      'done_points', coalesce(sum(story_points) FILTER (WHERE status = 'done'), 0),
      'remaining_points', coalesce(sum(story_points)
        FILTER (WHERE status NOT IN ('done','cancelled')), 0),
      'avg_cycle_hours', (SELECT avg(extract(epoch FROM completed_at - started_at) / 3600)
                            FROM public.agile_work_items
                           WHERE project_id = p_project_id
                             AND started_at IS NOT NULL AND completed_at IS NOT NULL),
      'avg_lead_hours', (SELECT avg(extract(epoch FROM completed_at - created_at) / 3600)
                           FROM public.agile_work_items
                          WHERE project_id = p_project_id AND completed_at IS NOT NULL),
      'velocity_history', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'sprint_id', s.id, 'name', s.name, 'velocity_points', s.velocity_points,
          'committed_points', s.committed_points, 'completed_points', s.completed_points)
          ORDER BY s.closed_at)
        FROM public.agile_sprints s
       WHERE s.project_id = p_project_id AND s.status = 'closed'), '[]'::jsonb))
    INTO metrics FROM public.agile_work_items WHERE project_id = p_project_id;
  SELECT coalesce(jsonb_agg(v), '[]'::jsonb) INTO violations FROM (
    SELECT jsonb_build_object('column', c.col, 'wip_limit', c.lim, 'wip_count', c.cnt) v
      FROM (SELECT col, coalesce((eff #>> ARRAY['config','kanban','wip_limits', col])::int, 0) lim,
                   (SELECT count(*) FROM public.agile_work_items i
                     WHERE i.project_id = p_project_id AND i.board_column = col
                       AND i.status NOT IN ('done','cancelled')) cnt
              FROM unnest(ARRAY['backlog','ready','in_progress','review']) col) c
     WHERE c.lim > 0 AND c.cnt > c.lim) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'remaining_points', greatest(0, total.pts - done.pts),
      'done_points', done.pts) ORDER BY d.day), '[]'::jsonb)
    INTO burndown
    FROM generate_series(current_date - 29, current_date, interval '1 day') d(day)
    CROSS JOIN LATERAL (SELECT coalesce(sum(story_points), 0) pts
                          FROM public.agile_work_items
                         WHERE project_id = p_project_id
                           AND (active_sprint IS NULL OR sprint_id = active_sprint)) total
    CROSS JOIN LATERAL (SELECT coalesce(sum(story_points), 0) pts
                          FROM public.agile_work_items
                         WHERE project_id = p_project_id
                           AND (active_sprint IS NULL OR sprint_id = active_sprint)
                           AND completed_at IS NOT NULL
                           AND completed_at::date <= d.day) done;
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', day, 'status', to_status,
      'events', n) ORDER BY day, to_status), '[]'::jsonb)
    INTO cfd FROM (SELECT created_at::date AS day, to_status, count(*) n
                     FROM public.agile_work_item_events
                    WHERE project_id = p_project_id AND to_status IS NOT NULL
                      AND created_at >= current_date - 29
                    GROUP BY 1, 2) e;
  RETURN jsonb_build_object('effective', eff, 'items', items, 'sprints', sprints,
    'releases', releases, 'metrics', metrics, 'wip_violations', violations,
    'burndown', burndown, 'burnup', burndown, 'cfd', cfd, 'sites', sites,
    'active_sprint_id', active_sprint);
END $$;

CREATE OR REPLACE FUNCTION public.methodology_portfolio_rollup()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'by_methodology', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('delivery_methodology', p.delivery_methodology,
        'projects', count(DISTINCT p.id),
        'open_items', count(i.id) FILTER (WHERE i.status NOT IN ('done','cancelled')),
        'done_items', count(i.id) FILTER (WHERE i.status = 'done'),
        'remaining_points', coalesce(sum(i.story_points)
          FILTER (WHERE i.status NOT IN ('done','cancelled')), 0),
        'handed_over_releases', (SELECT count(*) FROM public.agile_releases r
          JOIN public.projects pp ON pp.id = r.project_id
         WHERE pp.delivery_methodology = p.delivery_methodology
           AND r.status = 'handed_over')) row
        FROM public.projects p
        LEFT JOIN public.agile_work_items i ON i.project_id = p.id
       GROUP BY p.delivery_methodology) x), '[]'::jsonb),
    'generated_at', now());
END $$;

-- Local, opt-in, Human-in-the-Loop suggestions: deterministic rules over the
-- live board only, no external call, never changes state (can_execute=false).
CREATE OR REPLACE FUNCTION public.methodology_ai_suggestions(
  p_project_id uuid, p_body jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff jsonb; board jsonb; sugg jsonb := '[]'::jsonb; x text; v jsonb;
BEGIN
  eff := public.methodology_effective_config(p_project_id);
  IF NOT coalesce((eff #>> '{config,ai,suggestions_enabled}')::boolean, false) THEN
    RETURN jsonb_build_object('enabled', false, 'can_execute', false,
      'human_in_the_loop', true, 'provider', 'local', 'suggestions', '[]'::jsonb,
      'note', 'local suggestions are opt-in and disabled in settings');
  END IF;
  board := public.agile_board(p_project_id);
  FOR x IN SELECT jsonb_array_elements_text(eff -> 'missing_required_roles') LOOP
    sugg := sugg || jsonb_build_object('kind', 'missing_role', 'role', x,
      'en', 'Assign the missing required role: ' || x,
      'ar', 'عيّن الدور المطلوب الناقص: ' || x);
  END LOOP;
  FOR v IN SELECT jsonb_array_elements(board -> 'wip_violations') LOOP
    sugg := sugg || jsonb_build_object('kind', 'wip_exceeded',
      'column', v ->> 'column', 'wip_limit', v -> 'wip_limit',
      'wip_count', v -> 'wip_count',
      'en', 'WIP limit exceeded in column ' || (v ->> 'column'),
      'ar', 'تجاوز حد العمل الجاري في عمود ' || (v ->> 'column'));
  END LOOP;
  FOR v IN SELECT to_jsonb(i) FROM public.agile_work_items i
            WHERE i.project_id = p_project_id AND i.status = 'blocked'
              AND i.updated_at < now() - interval '48 hours' LOOP
    sugg := sugg || jsonb_build_object('kind', 'stale_blocked',
      'work_item_id', v ->> 'id', 'title', v ->> 'title',
      'en', 'Blocked item needs attention: ' || (v ->> 'title'),
      'ar', 'عنصر محظور يحتاج متابعة: ' || (v ->> 'title'));
  END LOOP;
  FOR v IN SELECT to_jsonb(r) FROM public.agile_releases r
            WHERE r.project_id = p_project_id AND r.status = 'ready'
              AND r.handover_record_ref IS NULL AND r.site_id IS NULL
              AND r.om_workflow_ref IS NULL LOOP
    sugg := sugg || jsonb_build_object('kind', 'release_handover_link',
      'release_id', v ->> 'id', 'name', v ->> 'name',
      'en', 'Ready release has no handover/O&M link: ' || (v ->> 'name'),
      'ar', 'إصدار جاهز بلا رابط تسليم/تشغيل: ' || (v ->> 'name'));
  END LOOP;
  RETURN jsonb_build_object('enabled', true, 'can_execute', false,
    'human_in_the_loop', true, 'provider', 'local',
    'scope', coalesce(p_body ->> 'scope', 'project'), 'suggestions', sugg);
END $$;

-- ---------------------------------------------------------------------------
-- Triggers: immutable event history, status timestamps, initiation apply.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agile_work_item_event_trg()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: trigger function, invoked only by its table trigger, never a direct caller surface.
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.started_at := CASE WHEN NEW.status IN ('in_progress','review')
      THEN coalesce(NEW.started_at, now()) ELSE NEW.started_at END;
    NEW.completed_at := CASE WHEN NEW.status = 'done'
      THEN coalesce(NEW.completed_at, now()) ELSE NEW.completed_at END;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status IN ('in_progress','review') AND NEW.started_at IS NULL THEN
      NEW.started_at := now();
    END IF;
    IF NEW.status = 'done' AND NEW.completed_at IS NULL THEN
      NEW.completed_at := now();
    END IF;
    IF NEW.status <> 'done' THEN NEW.completed_at := NULL; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.agile_work_item_event_after_trg()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: trigger function, invoked only by its table trigger, never a direct caller surface.
BEGIN
  INSERT INTO public.agile_work_item_events
    (project_id, work_item_id, event_type, from_status, to_status,
     from_sprint_id, to_sprint_id, points_delta, actor_id, payload)
  VALUES (NEW.project_id, NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'created'
         WHEN NEW.status IS DISTINCT FROM OLD.status THEN 'status_changed'
         WHEN NEW.sprint_id IS DISTINCT FROM OLD.sprint_id THEN 'sprint_changed'
         ELSE 'updated' END,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END, NEW.status,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.sprint_id END, NEW.sprint_id,
    coalesce(NEW.story_points, 0)
      - CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE coalesce(OLD.story_points, 0) END,
    public.app_actor(),
    jsonb_build_object('board_column', NEW.board_column, 'version', NEW.version));
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.agile_work_item_events_immutable_trg()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: trigger function, invoked only by its table trigger, never a direct caller surface.
BEGIN
  RAISE EXCEPTION 'agile work item events are immutable'
    USING ERRCODE = 'insufficient_privilege';
END $$;

-- Creation selection persists: the initiation package payload carries
-- identity.deliveryMethodology / handoverMode / agileBoardConfig; when the
-- project row is created on approval, apply them (default stays waterfall).
CREATE OR REPLACE FUNCTION public.methodology_apply_initiation_trg()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE payload jsonb; meth text;
BEGIN
  SELECT p.payload INTO payload FROM public.plc22_initiation_packages p
   WHERE p.code = NEW.code ORDER BY p.created_at DESC LIMIT 1;
  meth := payload #>> '{identity,deliveryMethodology}';
  IF meth IS NULL THEN
    SELECT default_methodology INTO meth FROM public.governance_scope_policies
     WHERE scope_type = 'org';
  END IF;
  IF meth IN ('waterfall','scrum','kanban','hybrid') THEN
    NEW.delivery_methodology := meth;
  END IF;
  IF payload #>> '{identity,handoverMode}'
       IN ('standard','agile_release','hybrid_stage_gate') THEN
    NEW.handover_mode := payload #>> '{identity,handoverMode}';
  END IF;
  IF jsonb_typeof(payload #> '{identity,agileBoardConfig}') = 'object' THEN
    NEW.agile_board_config := payload #> '{identity,agileBoardConfig}';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS agile_work_item_event_biu ON public.agile_work_items;
CREATE TRIGGER agile_work_item_event_biu
  BEFORE INSERT OR UPDATE ON public.agile_work_items
  FOR EACH ROW EXECUTE FUNCTION public.agile_work_item_event_trg();
DROP TRIGGER IF EXISTS agile_work_item_event_aiu ON public.agile_work_items;
CREATE TRIGGER agile_work_item_event_aiu
  AFTER INSERT OR UPDATE ON public.agile_work_items
  FOR EACH ROW EXECUTE FUNCTION public.agile_work_item_event_after_trg();
DROP TRIGGER IF EXISTS agile_work_item_events_immutable ON public.agile_work_item_events;
CREATE TRIGGER agile_work_item_events_immutable
  BEFORE UPDATE OR DELETE ON public.agile_work_item_events
  FOR EACH ROW EXECUTE FUNCTION public.agile_work_item_events_immutable_trg();
DROP TRIGGER IF EXISTS methodology_apply_initiation ON public.projects;
CREATE TRIGGER methodology_apply_initiation
  BEFORE INSERT ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.methodology_apply_initiation_trg();

-- Least-privilege EXECUTE: application role only, never PUBLIC.
DO $$ DECLARE fn text; BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.methodology_default_config()',
    'public.methodology_settings_get()',
    'public.methodology_settings_save(jsonb,text,int)',
    'public.methodology_effective_config(uuid)',
    'public.methodology_project_save(uuid,jsonb,text,int)',
    'public.agile_work_item_save(uuid,uuid,jsonb,text,int)',
    'public.agile_sprint_save(uuid,uuid,jsonb,text,int)',
    'public.agile_release_save(uuid,uuid,jsonb,text,int)',
    'public.project_methodology_role_save(uuid,uuid,jsonb,text,int)',
    'public.project_methodology_role_remove(uuid,uuid,text,int)',
    'public.agile_board(uuid)',
    'public.methodology_portfolio_rollup()',
    'public.methodology_ai_suggestions(uuid,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', fn);
    END IF;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY[
    'public.methodology_settings_read()',
    'public.methodology_config_merge(jsonb,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', fn);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION
      public.app_assignment_project_visible(uuid, text, "PermissionAction")
      TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION
      public.app_assignment_project_visible(uuid, text, "PermissionAction")
      TO sham_app;
  END IF;
  FOREACH fn IN ARRAY ARRAY[
    'public.agile_work_item_event_trg()',
    'public.agile_work_item_event_after_trg()',
    'public.agile_work_item_events_immutable_trg()',
    'public.methodology_apply_initiation_trg()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
  END LOOP;
END $$;

-- Data reset coverage: agile project data tables are reset with the project;
-- the reset roles hold the rights data_reset_core checks before any reset.
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['agile_sprints','agile_releases','agile_work_items',
                               'agile_work_item_events','project_methodology_roles'] LOOP
        EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
