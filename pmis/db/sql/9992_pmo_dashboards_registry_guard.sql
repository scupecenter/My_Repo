-- 9992_pmo_dashboards_registry_guard: the four PMO dashboard settings keys of
-- migrations 10285/10286/12413 registered in the central settings registry
-- (9639), and the two dashboard tables classified in the data reset plan.
-- Mirror: db/sql/9992_pmo_dashboards_registry_guard.sql (kept byte-identical).
--
-- Migrations 10285, 10286 and 12413 seed pmo.dashboard_templates,
-- pmo.dashboard_defaults, pmo.cross_filter_boards and pmo.hub_dashboard, but
-- carry no settings_registry declaration, so the completeness check flags all
-- four in in_settings_missing. The declarations cannot live in those
-- migrations themselves: migration folders run in name order, so a 1xxxx
-- number replays before 9639 creates settings_registry and 9640 adds the
-- declaration columns. Renumbered from 9986: that number is
-- ai_cost_ledger in #4059, the keeper. The number 9992 keeps lexical
-- order after 9640 and after 10285/10286/12413. Each key is declared once
-- with the exact default its seed carries, global scope only (the readers in
-- 10285/10286/12413 read the settings table), its owner door, the PMO
-- dashboards screen, an editor with Arabic and English labels, its audit
-- policy and its where-used consumers (the actual reader functions, with
-- disable effect, priority, policy version and input field per key). No default value changes and an
-- admin-set value is never touched.
-- Data reset: pmo_dashboards (dashboards created from a template) and
-- pmo_user_prefs (favourite dashboard, PMO role, last filter) are KEEP, as
-- docs/ops/data-reset.md already records; they take their place in the keep
-- list of data_reset_plan (0152 pattern, as 9672). A KEEP table needs no
-- delete order, but the reset role needs SELECT and UPDATE on it (0152
-- coverage check, as pmo_fx_rates in 9613).
-- RLS on settings_registry is unchanged
-- (9639) and on pmo_dashboards / pmo_user_prefs is unchanged (10285/10286).
-- Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.dashboard_templates', 'pmo', 'object', '{"version": 1, "templates": [{"key": "program", "title_en": "Program", "title_ar": "البرنامج", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "program-projects", "board": "portfolio", "kind": "list", "widget_code": "program-projects", "metric_key": null}, {"key": "project-health", "board": "portfolio", "kind": "health", "widget_code": "project-health", "metric_key": "portfolio_health"}, {"key": "upcoming-milestones", "board": "intelligence", "kind": "milestones", "widget_code": "upcoming-milestones", "metric_key": null}, {"key": "program-risks", "board": "intelligence", "kind": "risks", "widget_code": "program-risks", "metric_key": "risk_exposure"}]}, {"key": "contracts", "title_en": "Contracts", "title_ar": "العقود", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "contracts-table", "board": "portfolio", "kind": "table", "widget_code": "contracts-table", "metric_key": null}, {"key": "contracts-value", "board": "portfolio", "kind": "value", "widget_code": "contracts-value", "metric_key": "contracts_value"}, {"key": "contracts-due", "board": "intelligence", "kind": "due-dates", "widget_code": "contracts-due", "metric_key": null}, {"key": "contracts-at-risk", "board": "intelligence", "kind": "risks", "widget_code": "contracts-at-risk", "metric_key": "contracts_at_risk"}]}, {"key": "finance", "title_en": "Finance", "title_ar": "المالية", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "portfolio-budget", "board": "portfolio", "kind": "budget", "widget_code": "portfolio-budget", "metric_key": "portfolio_budget"}, {"key": "cpi-deviation", "board": "intelligence", "kind": "evm", "widget_code": "cpi-deviation", "metric_key": "cpi"}, {"key": "financial-s-curve", "board": "intelligence", "kind": "chart", "widget_code": "financial-s-curve", "metric_key": "earned_value"}, {"key": "eac-forecast", "board": "project", "kind": "forecast", "widget_code": "eac-forecast", "metric_key": "eac"}]}]}'::jsonb, 'admin_set_pmo_dashboard_templates', '/pmo/dashboards', 'PMO dashboard templates (10285): program, contracts and finance templates with their tiles, enablement and scopes; changed only through admin_set_pmo_dashboard_templates. Disable effect: a template with enabled=false is refused at create (preview still shows it); removing a template stops new dashboards from it, existing dashboards stay. Priority: template enabled+scope gate create; a personal favourite never overrides a disabled template for creation. Policy version: the value version increments on every admin save (If-Match). Input: dedicated template fields on the PMO dashboards settings screen, saved only through admin_set_pmo_dashboard_templates.', 'pmo dashboards registry guard (9992): key seeded by migration 10285, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","templates"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO dashboard templates","label_ar":"قوالب لوحات مكتب إدارة المشاريع","order":120}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"db","reader":"pmo_dashboard_templates_json()","en":"Template list read","ar":"قراءة قائمة القوالب"},{"surface":"db","reader":"pmo_dashboard_preview(text)","en":"Template preview","ar":"معاينة قالب"},{"surface":"db","reader":"pmo_dashboard_create_from_template(text,text,text,text)","en":"Create from template (enabled+scope enforced)","ar":"إنشاء من قالب مع فرض التفعيل والنطاق"},{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.dashboard_defaults', 'pmo', 'object', '{"version": 1, "executive": "portfolio", "pmo": "intelligence", "delivery": "project"}'::jsonb, 'admin_set_pmo_dashboard_defaults', '/pmo/dashboards', 'Default PMO dashboards per role (10286, policy version 1 inside the value): executive, PMO and delivery map to a board; a personal favourite overrides the map; changed only through admin_set_pmo_dashboard_defaults. Disable effect: no off switch; clearing a role mapping falls back to the built-in board for that role. Priority: personal favourite first, then this role map, then the first base board. Policy version: the value version increments on every admin save (If-Match). Input: per-role board fields on the PMO dashboards settings screen, saved only through admin_set_pmo_dashboard_defaults.', 'pmo dashboards registry guard (9992): key seeded by migration 10286, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","executive","pmo","delivery"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"Default PMO dashboards per role","label_ar":"لوحات مكتب إدارة المشاريع الافتراضية حسب الدور","order":121}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"db","reader":"pmo_dashboard_defaults_json()","en":"Role map read","ar":"قراءة خريطة الأدوار"},{"surface":"db","reader":"pmo_my_dashboard()","en":"My default dashboard (favourite, then role map, then fallback)","ar":"لوحتي الافتراضية"},{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.cross_filter_boards', 'pmo', 'object', '{"version": 1, "enabled": true, "boards": ["portfolio", "intelligence", "project"]}'::jsonb, 'admin_set_pmo_cross_filter_boards', '/pmo/dashboards', 'Boards that take part in the shared cross-filter (10286, policy version 1 inside the value): all PMO boards by default; disabling only stops a board sharing the filter and reading never widens; changed only through admin_set_pmo_cross_filter_boards. Disable effect: enabled=false stops every board sharing the filter (filter_applied=false); boards and data stay readable under their own grants, reading never widens. Priority: the enabled switch first, then board membership in the list; the filter only narrows. Policy version: the value version increments on every admin save (If-Match). Input: enabled switch and board list fields on the PMO dashboards settings screen, saved only through admin_set_pmo_cross_filter_boards.', 'pmo dashboards registry guard (9992): key seeded by migration 10286, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","boards"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO cross-filter boards","label_ar":"لوحات المرشح المشترك لمكتب إدارة المشاريع","order":122}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"db","reader":"pmo_cross_filter_boards_json()","en":"Cross-filter boards read","ar":"قراءة لوحات المرشح المشترك"},{"surface":"db","reader":"pmo_dashboard_read(text,jsonb)","en":"Shared cross-filter applied per board (narrows only, project by identity+membership)","ar":"تطبيق المرشح المشترك"},{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.hub_dashboard', 'pmo', 'object', '{"version": 1, "settle_warn_days": 30, "tabs": {"finance": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FIN_OFFICER"]}, "cars": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FLEET_DISPATCHER"]}, "requests": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FLEET_DISPATCHER", "PROJ_SUPPORT"]}}}'::jsonb, 'admin_set_pmo_hub_dashboard_settings', '/pmo/dashboards', 'PMO hub dashboard (12413): one tab per hub (finance, cars, requests), each tab enabled and the positions that may open it, and the settlement warning days; changed only through admin_set_pmo_hub_dashboard_settings. Disable effect: a tab with enabled=false returns null with no number, row or link; empty positions leave only System Admin or register view holders, region-limited. Priority: tab enabled switch first, then listed positions (all-region reading) or register view regions; settle_warn_days is the only overdue threshold for totals and detail. Policy version: the value version increments on every admin save (If-Match). Input: per-tab enabled/positions and settle_warn_days fields on the PMO dashboards settings screen, saved only through admin_set_pmo_hub_dashboard_settings.', 'pmo dashboards registry guard (9992): key seeded by migration 12413, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","settle_warn_days","tabs"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO hub dashboard","label_ar":"لوحة مراكز مكتب إدارة المشاريع","order":123}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"db","reader":"pmo_hub_dashboard_json()","en":"Hub tabs live reading (tabs, positions, settle_warn_days)","ar":"قراءة تبويبات المراكز الحية"},{"surface":"db","reader":"pmo_hub_dashboard_settings_json()","en":"Hub settings + catalogue read","ar":"قراءة إعدادات المراكز وكتالوجها"},{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152 pattern, as 9672): dashboards created from a
-- template and per-user PMO prefs are configuration/user state (KEEP).
-- Idempotent: a table already in the plan is left alone.
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_dashboards', 'pmo_user_prefs'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF to_regclass('public.' || t) IS NOT NULL AND position(quote_literal(t) IN def) = 0 THEN
      IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
      EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ' || quote_literal(t));
    END IF;
  END LOOP;
END $$;

GRANT SELECT, UPDATE ON public.pmo_dashboards, public.pmo_user_prefs TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_dashboards_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9992, 'registered', 4,
          'reset_keep', jsonb_build_array('pmo_dashboards', 'pmo_user_prefs')),
        'The four PMO dashboard settings keys registered in the central registry and the dashboard tables classified KEEP in the data reset plan (migration 9992).');

-- PLAN14-08 last gap: a PMO type / delegation-limit change governs the NEXT
-- decision only, never a recorded one, and the policy version in force is
-- recorded on the decision itself. The type (9629) changes governance only
-- (gates_features/gates_settings stay false in every type) and the limits
-- document already carries a version that increments on every save, but no
-- decision stored which type/limits version judged it: pmo_can_approve and
-- pmo_delegation_check returned neither, and pmo_stage_gate_decisions (9795)
-- had no policy column, so a later change silently re-described history.
-- pmo_policy_snapshot() is the one stamp: type, governance, limits version
-- and the financial delegation bands in force. A BEFORE INSERT trigger
-- stamps it server-side on every gate decision (any client-supplied value
-- is overwritten); decisions are append-only (9795 immutable trigger), so
-- the stamp can never be rewritten and a type/limit change applies only to
-- decisions recorded after it. Existing rows keep NULL: no policy is
-- invented for a decision recorded before this stamp existed.
CREATE OR REPLACE FUNCTION public.pmo_policy_snapshot() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t text := public.pmo_type_current(); cfg jsonb := public.pmo_governance_limits_cfg();
BEGIN
  RETURN jsonb_build_object(
    'policy_version', 'pmo.type=' || t || ';pmo.governance_limits=v' || coalesce((cfg ->> 'version')::int, 0),
    'type', t,
    'governance', public.pmo_governance(t),
    'governance_limits_version', coalesce((cfg ->> 'version')::int, 0),
    'financial_delegation', cfg -> 'financial_delegation',
    'effective', 'next_decisions_only');
END $$;

ALTER TABLE public.pmo_stage_gate_decisions
  ADD COLUMN IF NOT EXISTS policy_snapshot jsonb;

CREATE OR REPLACE FUNCTION public.pmo_stage_gate_decision_stamp_policy() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.policy_snapshot := public.pmo_policy_snapshot();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pmo_stage_gate_decisions_stamp_policy ON public.pmo_stage_gate_decisions;
CREATE TRIGGER pmo_stage_gate_decisions_stamp_policy
  BEFORE INSERT ON public.pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.pmo_stage_gate_decision_stamp_policy();

-- The recorded stamp is readable with the decision (9795 body plus the one field).
CREATE OR REPLACE FUNCTION public.pmo_stage_gate_decision_json(p_dec public.pmo_stage_gate_decisions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p_dec.id, 'gate_key', p_dec.gate_key, 'subject_kind', p_dec.subject_kind,
    'subject_id', p_dec.subject_id, 'round', p_dec.round, 'decision', p_dec.decision, 'goal_id', p_dec.goal_id,
    'decided_by', p_dec.decided_by, 'decided_by_name', u.display_name, 'decided_at', p_dec.decided_at,
    'note', p_dec.note, 'evidence', p_dec.evidence, 'quorum_evaluation', p_dec.quorum_evaluation,
    'policy_snapshot', p_dec.policy_snapshot,
    'created_at', p_dec.created_at)
  FROM (SELECT 1) one LEFT JOIN public.users u ON u.id = p_dec.decided_by;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_policy_snapshot()', 'pmo_stage_gate_decision_stamp_policy()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_policy_snapshot() TO pmis_app';
  END IF;
END $$;

-- Registry truth for the two keys this stamp reads (declared by 9888 with a
-- web route as the only consumer): the actual readers are the decision
-- doors, and each option declares owner/scope/input/default/priority/policy
-- version/reader/disable effect. Declaration only; no value is touched.
UPDATE public.settings_registry SET
  description = 'PMO type (9629): supportive, controlling, directive or strategic. Owner: System Admin. Scope: global. Input: type field on Settings > Data > PMO type, saved only through pmo_type_save_all with reason. Default: controlling. Priority: the type routes approval and sets compliance/direct management only; it never gates a feature or a setting (gates_features/gates_settings false in every type) and never grants outside a project. Policy version: recorded on each decision as pmo.type=<type> inside policy_snapshot. Reader: pmo_type_current()/pmo_can_approve(text,numeric,text)/pmo_gate_can_decide. Disable effect: no off switch; switching changes governance for the next decisions only, recorded decisions keep their stamped policy_snapshot.',
  consumers = '[{"surface":"db","reader":"pmo_can_approve(text,numeric,text)","en":"Approval routing by live type","ar":"توجيه الاعتماد حسب النوع الحي"},{"surface":"db","reader":"pmo_gate_can_decide(text,text,uuid,uuid)","en":"Gate decision rights by live type","ar":"حقوق قرار البوابة حسب النوع الحي"},{"surface":"db","reader":"pmo_policy_snapshot()","en":"Policy stamp recorded on each decision","ar":"ختم السياسة المسجل عند كل قرار"},{"surface":"web","route":"/admin/settings/data/pmo-type","en":"PMO type screen","ar":"شاشة نوع مكتب إدارة المشاريع"}]'::jsonb,
  updated_at = now()
WHERE key = 'pmo.type';
UPDATE public.settings_registry SET
  description = 'PMO governance limits (9629): financial delegation bands, tolerances, risk appetite, compliance. Owner: System Admin. Scope: global. Input: delegation band/limit fields on Settings > Data > PMO type, saved only through pmo_type_save_all/admin_save_pmo_governance_limits with reason and If-Match version. Default: enforcement off, all bands 0. Priority: an enforced band above the actor role refuses or escalates the next decision; it never widens project authority. Policy version: the document version increments on every save and is recorded on each decision as pmo.governance_limits=v<version> inside policy_snapshot. Reader: pmo_delegation_check(text,numeric,text)/pmo_can_approve(text,numeric,text)/pmo_policy_snapshot(). Disable effect: enabled=false stops band enforcement for the next decisions only; recorded decisions keep their stamped bands and version.',
  consumers = '[{"surface":"db","reader":"pmo_delegation_check(text,numeric,text)","en":"Delegation band check","ar":"فحص حد التفويض"},{"surface":"db","reader":"pmo_can_approve(text,numeric,text)","en":"Routing plus delegation band","ar":"التوجيه وحد التفويض"},{"surface":"db","reader":"pmo_policy_snapshot()","en":"Policy stamp recorded on each decision","ar":"ختم السياسة المسجل عند كل قرار"},{"surface":"web","route":"/admin/settings/data/pmo-type","en":"PMO type screen","ar":"شاشة نوع مكتب إدارة المشاريع"}]'::jsonb,
  updated_at = now()
WHERE key = 'pmo.governance_limits';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_policy_snapshot_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9992, 'stamp', 'pmo_stage_gate_decisions.policy_snapshot',
          'effective', 'next_decisions_only'),
        'PMO type/delegation-limit policy version stamped server-side on each gate decision; a change governs the next decisions only (migration 9992, PLAN14-08).');
