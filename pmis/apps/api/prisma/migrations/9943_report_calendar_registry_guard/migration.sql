-- 9943_report_calendar_registry_guard (contract 0.15.9943): the report calendar
-- settings key registered in the central registry, and the report alert pending
-- clock given its place in the data reset delete order.
-- Mirror: db/sql/9943_report_calendar_registry_guard.sql (kept byte-identical).
--
-- Migration 11712 seeds reports.calendar_subscriptions (scheduling calendar and
-- delivery subscriptions) with its own normalize/cfg/state/admin setter and guard
-- triggers, but carries no settings_registry declaration, so the completeness
-- check flags it in in_settings_missing. The declaration cannot live in 11712
-- itself: migration folders run in name order, so a 1xxxx number replays before
-- 9639 creates settings_registry and 9640 adds the declaration columns. The
-- number 9943 is free on main and keeps lexical order after 9640.
-- The key is declared once with the exact default migration 11712 seeds (the
-- calendar on, subscriptions OFF until a System Admin enables them), global
-- scope only (the readers read the settings table), owner door
-- admin_set_reports_calendar, its Scheduled export screen, an editor with Arabic
-- and English labels, its audit policy (the setter already needs a reason and
-- step-up) and its where-used consumers.
-- Data reset: migration 0900 classified report_alert_hits as a log and
-- report_alert_pending as DELETE (part 'sites') in data_reset_plan, and 11712
-- classified report_delivery_subscriptions as KEEP, but report_alert_pending
-- never took its place in data_reset_core's delete order, so a reset refused
-- outright. The pending clock is deleted before the baseline rows (children
-- first), as 9643-9646 and 9900 do for their DELETE tables. Only the
-- seven-argument data_reset_core carries the delete order list.
-- No default value changes and an admin-set value is never touched. No
-- permission, role or grant change beyond the reset owner's rights below; RLS
-- on settings_registry is unchanged (9639). Notifications stay central
-- (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.calendar_subscriptions', 'reports', 'object', '{"calendar_enabled":true,"subscriptions_enabled":false,"max_subscriptions_per_user":20,"conflict_threshold":3,"weekend_days":[5,6],"digest_enabled":true,"default_send_time":8,"allowed_formats":["csv","pdf","xlsx"],"allowed_channels":["in_app","mail","both"],"holidays":[],"holiday_policy":"flag","missed_alert_hours":24,"schedule_version_mode":"follow"}'::jsonb, 'admin_set_reports_calendar', '/settings/data/export', 'Report scheduling calendar and delivery subscriptions (migration 11712): the calendar, weekend days, conflict threshold, digest and format/channel choices; subscriptions are off until a System Admin enables them. Changed only through admin_set_reports_calendar.', 'report calendar registry guard (9943): key seeded by migration 11712, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["calendar_enabled","subscriptions_enabled","max_subscriptions_per_user","conflict_threshold","weekend_days","digest_enabled","default_send_time","allowed_formats","allowed_channels","holidays","holiday_policy","missed_alert_hours","schedule_version_mode"]}'::jsonb, '{"control":"json","section":"data/export","label_en":"Report calendar and subscriptions","label_ar":"تقويم التقارير والاشتراكات","order":1}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/export","en":"Scheduled export: calendar and subscriptions","ar":"التصدير المجدول: التقويم والاشتراكات"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset classification, idempotent: the three tables of 0900/11712 keep
-- the decisions those migrations gave them, restated here so the plan and the
-- delete order can never drift apart again.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_alert_hits''' IN def) = 0 THEN
    IF position('''job_runs'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the job_runs log anchor was not found'; END IF;
    def := replace(def, '''job_runs'',', '''job_runs'', ''report_alert_hits'',');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_alert_pending''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries delete anchor was not found'; END IF;
    def := replace(def, '(''baseline_entries'', ''delete''',
      '(''report_alert_pending'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_delivery_subscriptions''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''report_delivery_subscriptions''');
    EXECUTE def;
  END IF;
END $$;

-- Data reset delete order: a DELETE classification alone is not enough, the
-- pending clock must also take its place in data_reset_core's order (children
-- first, before the baseline rows), or the reset refuses it outright.
DO $$
DECLARE def text;
  marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''report_alert_pending''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
    EXECUTE replace(def, marker, '''report_alert_pending'', ' || marker);
  END IF;
END $$;

GRANT SELECT, UPDATE, DELETE ON public.report_alert_hits, public.report_alert_pending TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.report_delivery_subscriptions TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_calendar_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9943, 'registered', 1,
          'reset_delete_order', jsonb_build_array('report_alert_pending')),
        'The report calendar settings key registered in the central registry and the report alert pending clock placed in the data reset delete order (migration 9943, contract 0.15.9943).');
