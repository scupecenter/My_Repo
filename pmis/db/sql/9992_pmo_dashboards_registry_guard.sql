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
-- policy and its where-used consumers. No default value changes and an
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
  ('pmo.dashboard_templates', 'pmo', 'object', '{"version": 1, "templates": [{"key": "program", "title_en": "Program", "title_ar": "البرنامج", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "program-projects", "board": "portfolio", "kind": "list", "widget_code": "program-projects", "metric_key": null}, {"key": "project-health", "board": "portfolio", "kind": "health", "widget_code": "project-health", "metric_key": "portfolio_health"}, {"key": "upcoming-milestones", "board": "intelligence", "kind": "milestones", "widget_code": "upcoming-milestones", "metric_key": null}, {"key": "program-risks", "board": "intelligence", "kind": "risks", "widget_code": "program-risks", "metric_key": "risk_exposure"}]}, {"key": "contracts", "title_en": "Contracts", "title_ar": "العقود", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "contracts-table", "board": "portfolio", "kind": "table", "widget_code": "contracts-table", "metric_key": null}, {"key": "contracts-value", "board": "portfolio", "kind": "value", "widget_code": "contracts-value", "metric_key": "contracts_value"}, {"key": "contracts-due", "board": "intelligence", "kind": "due-dates", "widget_code": "contracts-due", "metric_key": null}, {"key": "contracts-at-risk", "board": "intelligence", "kind": "risks", "widget_code": "contracts-at-risk", "metric_key": "contracts_at_risk"}]}, {"key": "finance", "title_en": "Finance", "title_ar": "المالية", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [{"key": "portfolio-budget", "board": "portfolio", "kind": "budget", "widget_code": "portfolio-budget", "metric_key": "portfolio_budget"}, {"key": "cpi-deviation", "board": "intelligence", "kind": "evm", "widget_code": "cpi-deviation", "metric_key": "cpi"}, {"key": "financial-s-curve", "board": "intelligence", "kind": "chart", "widget_code": "financial-s-curve", "metric_key": "earned_value"}, {"key": "eac-forecast", "board": "project", "kind": "forecast", "widget_code": "eac-forecast", "metric_key": "eac"}]}]}'::jsonb, 'admin_set_pmo_dashboard_templates', '/pmo/dashboards', 'PMO dashboard templates (10285): program, contracts and finance templates with their tiles, enablement and scopes; changed only through admin_set_pmo_dashboard_templates.', 'pmo dashboards registry guard (9992): key seeded by migration 10285, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","templates"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO dashboard templates","label_ar":"قوالب لوحات مكتب إدارة المشاريع","order":120}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.dashboard_defaults', 'pmo', 'object', '{"version": 1, "executive": "portfolio", "pmo": "intelligence", "delivery": "project"}'::jsonb, 'admin_set_pmo_dashboard_defaults', '/pmo/dashboards', 'Default PMO dashboards per role (10286, policy version 1 inside the value): executive, PMO and delivery map to a board; a personal favourite overrides the map; changed only through admin_set_pmo_dashboard_defaults.', 'pmo dashboards registry guard (9992): key seeded by migration 10286, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","executive","pmo","delivery"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"Default PMO dashboards per role","label_ar":"لوحات مكتب إدارة المشاريع الافتراضية حسب الدور","order":121}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.cross_filter_boards', 'pmo', 'object', '{"version": 1, "enabled": true, "boards": ["portfolio", "intelligence", "project"]}'::jsonb, 'admin_set_pmo_cross_filter_boards', '/pmo/dashboards', 'Boards that take part in the shared cross-filter (10286, policy version 1 inside the value): all PMO boards by default; disabling only stops a board sharing the filter and reading never widens; changed only through admin_set_pmo_cross_filter_boards.', 'pmo dashboards registry guard (9992): key seeded by migration 10286, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","boards"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO cross-filter boards","label_ar":"لوحات المرشح المشترك لمكتب إدارة المشاريع","order":122}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.hub_dashboard', 'pmo', 'object', '{"version": 1, "settle_warn_days": 30, "tabs": {"finance": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FIN_OFFICER"]}, "cars": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FLEET_DISPATCHER"]}, "requests": {"enabled": true, "positions": ["PMO_MANAGER", "PMO_ANALYST", "PMO_COORDINATOR", "FIN_ADVISOR", "FLEET_DISPATCHER", "PROJ_SUPPORT"]}}}'::jsonb, 'admin_set_pmo_hub_dashboard_settings', '/pmo/dashboards', 'PMO hub dashboard (12413): one tab per hub (finance, cars, requests), each tab enabled and the positions that may open it, and the settlement warning days; changed only through admin_set_pmo_hub_dashboard_settings.', 'pmo dashboards registry guard (9992): key seeded by migration 12413, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","settle_warn_days","tabs"]}'::jsonb, '{"control":"json","section":"pmo/dashboards","label_en":"PMO hub dashboard","label_ar":"لوحة مراكز مكتب إدارة المشاريع","order":123}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/pmo/dashboards","en":"PMO dashboards","ar":"لوحات مكتب إدارة المشاريع"}]'::jsonb)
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
