-- 9679_portfolio_registry_keys_primer_brand (contract 0.15.9679): the portfolio settings keys
-- declared in the central registry, and the primer UI design registered as the seventh profile.
-- Mirror: db/sql/9679_portfolio_registry_keys_primer_brand.sql (kept byte-identical).
--
-- portfolio.insight (10947) and dashboard.portfolio_exceptions (11614) are seeded by migrations
-- that run before the settings registry (9639) in lexical order on a fresh install, so their
-- guarded registry inserts cannot run there; this migration declares both keys once with their
-- seed defaults (both off by default) so the completeness check stays empty on every install.
-- No default value changes and an admin-set value is never touched.
--
-- The primer profile (styles/tokens.css [data-brand=primer], light and dark) becomes selectable:
-- users.ui_brand accepts it and ui_brands() lists it, beside the six existing designs. Visual
-- only; status colours never change with a design. The ui_brands() list and the
-- users_ui_brand_check constraint below are the full seven-design superset (the six
-- existing designs plus primer), identical to the primer registration in the design
-- carrier, so whichever of the two merges second leaves the same seven designs.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('portfolio.insight', 'portfolio', 'object', '{"enabled": false, "benchmark_min_sample": 3, "capability_target_maturity": 3, "coverage_default_radius_km": 5, "engagement_overdue_days": 7, "contractor360_min_sample": 3, "notify_admins": true}'::jsonb, 'admin_set_portfolio_insight_settings', '/settings/dashboard', 'Portfolio insight pack (migration 10947): stakeholder engagement, benchmarking, capability map, contractor 360, coverage layer, lessons. Off by default.',
   'portfolio registry keys (9679): key seeded by the portfolio carrier, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"screens/dashboard","label_en":"Portfolio insight","label_ar":"رؤى المحفظة","order":160}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"}]'::jsonb),
  ('dashboard.portfolio_exceptions', 'dashboard', 'object', '{"enabled":false,"spi_threshold":0.9,"lag_pp_threshold":10,"site_lag_pp_threshold":25,"decision_window_days":7,"max_items":10,"ordering":"severity","include_regions":true,"include_unassigned":true,"freshness_warn_days":7,"perf_p95_budget_ms":300}'::jsonb, 'admin_save_portfolio_exceptions', '/settings/dashboard', 'Exception-first portfolio dashboard (migration 11614): thresholds, decision window, ordering and budgets. Off by default.',
   'portfolio registry keys (9679): key seeded by the portfolio carrier, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"screens/dashboard","label_en":"Portfolio exceptions","label_ar":"استثناءات المحفظة","order":151}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The seventh UI design: primer.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_ui_brand_check;
ALTER TABLE public.users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sham', 'executive', 'field', 'obsidian', 'sahara', 'primer'));

CREATE OR REPLACE FUNCTION public.ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['current', 'sham', 'executive', 'field', 'obsidian', 'sahara', 'primer']::text[]
$$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('portfolio_registry_keys_primer_brand_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9679, 'registered', 2, 'ui_brands', 7),
        'The portfolio settings keys registered in the central registry and the primer UI design registered (migration 9679, contract 0.15.9679).');
