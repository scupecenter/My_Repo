-- 9987_pmo_cycle_registry_guard: registry declarations for the two PMO cycle settings keys seeded by
-- 12526 and written by the 12527 door. No second money ledger: custody money lives in the one
-- Financial Hub ledger (9613/12323, #987) and vehicles in the Car Dispatcher register (#3039).
-- 1xxxx replays before 9639 (settings_registry) in lexical order on a fresh install, so the declarations
-- live here, after the registry exists (the 9983/9986 guard pattern). Mirror: db/sql/9987_pmo_cycle_registry_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.requests', 'pmo', 'object', '{"enabled": false, "positions": {"vehicle": "FLEET_DISPATCHER", "advance": "FIN_ADVISOR", "assignment": "PMO_MANAGER"}}'::jsonb, 'admin_save_setting', '/settings/pmo/cycle', 'Unified PMO request (12526): executor position per kind, chosen by PMO from its agreed positions. Off by default.', 'pmo requests (12526/12527): key seeded by its migration, declared with its screen', now(), ARRAY['global'], '{"required_keys":["enabled","positions"]}'::jsonb, '{"control":"json","section":"pmo/cycle","label_en":"Unified PMO requests","label_ar":"طلبات PMO الموحدة","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/cycle","en":"PMO cycle settings","ar":"إعدادات دورة PMO"}]'::jsonb),
  ('pmo_cycle.settings', 'pmo', 'object', '{"version": 0}'::jsonb, 'admin_save_setting', '/settings/pmo/cycle', 'PMO cycle routing (12527): specialist roles, named assignees, PMO approver.', 'pmo plan cycle (12527): key written by its door, declared with its screen', now(), ARRAY['global'], '{"required_keys":["version"]}'::jsonb, '{"control":"json","section":"pmo/cycle","label_en":"PMO plan cycle routing","label_ar":"توجيه دورة خطة PMO","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/pmo/cycle","en":"PMO cycle settings","ar":"إعدادات دورة PMO"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;


-- Late binding of the 12527 project foreign keys: projects (2640/9643) sorts
-- after 12527 in lexical order, so on a fresh install 12527 leaves
-- daily_plan_rows.project_id and daily_plan_row_needs.project_id as plain
-- uuid columns; bind them here, after projects exists. On an upgraded
-- database 12527 already bound them and this is a no-op.
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'daily_plan_rows_project_id_fk') THEN
    ALTER TABLE public.daily_plan_rows ADD CONSTRAINT daily_plan_rows_project_id_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE SET NULL;
  END IF;
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'daily_plan_row_needs_project_id_fk') THEN
    ALTER TABLE public.daily_plan_row_needs ADD CONSTRAINT daily_plan_row_needs_project_id_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE SET NULL;
  END IF;
END $$;

-- Data-reset delete order for the PMO cycle tables (12526/12527): 12527 classified them in
-- data_reset_plan(), but data_reset_core also needs each delete table in its foreign-key delete
-- order (children before parents, before the baseline rows anchor 9927 uses), and the reset role
-- needs SELECT/DELETE on them. Without this the coverage guard refuses every reset
-- ("tables without a place in the delete order of data_reset_core"). Patched in place here, after
-- every later-sorting data-reset redefinition; idempotent.
DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_request_escalations''' IN def) > 0 THEN
      found := true;
    ELSIF position('''report_alert_pending'', ''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      -- 9991 (sorting after this guard) anchors on report_alert_pending directly before the
      -- baseline pair: the PMO cycle tables go before report_alert_pending, never between it
      -- and baseline_entries, or 9991's delete-order anchor is not found on a fresh install.
      def := replace(def, '''report_alert_pending'', ''baseline_entries'', ''baseline_versions'',',
        '''pmo_request_escalations'', ''pmo_request_events'', ''pmo_assignment_drafts'', ''pmo_requests'', ''daily_plan_row_needs'', ''report_alert_pending'', ''baseline_entries'', ''baseline_versions'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found';
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.pmo_request_escalations, public.pmo_request_events,
      public.pmo_assignment_drafts, public.pmo_requests, public.daily_plan_row_needs TO pmis_reset_owner;
  END IF;
END $$;
