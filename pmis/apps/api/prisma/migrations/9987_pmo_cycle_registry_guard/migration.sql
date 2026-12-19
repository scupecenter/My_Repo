-- 9987_pmo_cycle_registry_guard: registry declarations for the three PMO cycle settings keys seeded by
-- 12525/12526 and written by the 12527 door, and data-reset classification of the 12525 hub ledger tables.
-- 1xxxx replays before 9639 (settings_registry) in lexical order on a fresh install, so the declarations
-- live here, after the registry exists (the 9983/9986 guard pattern). Mirror: db/sql/9987_pmo_cycle_registry_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.ledger', 'pmo', 'object', '{"enabled": false, "require_request": true, "allow_over_limit": false}'::jsonb, 'admin_save_setting', '/settings/pmo/ledger', 'PMO central hub ledger (12525): money and vehicle stock, per-project allocation through a request, reports by project. Off by default.', 'pmo ledger (12525/12527): key seeded by its migration, declared with its screen', now(), ARRAY['global'], '{"required_keys":["enabled","require_request","allow_over_limit"]}'::jsonb, '{"control":"json","section":"pmo/ledger","label_en":"PMO central hub ledger","label_ar":"دفتر مخزون PMO المركزي","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/ledger","en":"PMO ledger settings","ar":"إعدادات دفتر PMO"}]'::jsonb),
  ('pmo.requests', 'pmo', 'object', '{"enabled": false, "positions": {"vehicle": "FLEET_DISPATCHER", "advance": "FIN_ADVISOR", "assignment": "PMO_MANAGER"}}'::jsonb, 'admin_save_setting', '/settings/pmo/ledger', 'Unified PMO request (12526): executor position per kind, chosen by PMO from its agreed positions. Off by default.', 'pmo requests (12526/12527): key seeded by its migration, declared with its screen', now(), ARRAY['global'], '{"required_keys":["enabled","positions"]}'::jsonb, '{"control":"json","section":"pmo/ledger","label_en":"Unified PMO requests","label_ar":"طلبات PMO الموحدة","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/ledger","en":"PMO ledger settings","ar":"إعدادات دفتر PMO"}]'::jsonb),
  ('pmo_cycle.settings', 'pmo', 'object', '{"version": 0}'::jsonb, 'admin_save_setting', '/settings/pmo/ledger', 'PMO cycle routing (12527): specialist roles, named assignees, PMO approver.', 'pmo plan cycle (12527): key written by its door, declared with its screen', now(), ARRAY['global'], '{"required_keys":["version"]}'::jsonb, '{"control":"json","section":"pmo/ledger","label_en":"PMO plan cycle routing","label_ar":"توجيه دورة خطة PMO","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/ledger","en":"PMO ledger settings","ar":"إعدادات دفتر PMO"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE def text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_ledger_accounts''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''pmo_ledger_accounts''');
  END IF;
  IF position('''pmo_stock_entries''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    def := replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_stock_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), '
      || '(''pmo_project_allocations'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), '
      || '(''baseline_entries'', ''delete''');
  END IF;
  EXECUTE def;
END $$;
