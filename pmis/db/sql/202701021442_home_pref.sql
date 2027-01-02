-- 202701021442_home_pref (contract 0.15.4071, settings deep review item 20): the appearance dimensions gain `home_screen`, the landing page opened after sign-in.
-- Mirror of this file: apps/api/prisma/migrations/202701021442_home_pref/migration.sql (kept byte-identical).
--
-- WHY. The page opened after sign-in was a per-user choice kept in the person's own draft store, invisible to the organization and outside the audited appearance
-- framework. It is an appearance choice like the others: the personal appearance framework (users.ui_prefs, the organization defaults in Settings > Identity, the admin
-- personal-choice lock, the audited idm_update_own_profile door, My profile > Appearance) already carries each per-user choice, so the landing page joins it as a
-- dimension (as settings_mode did in 0842) instead of a table and a door of its own.
--
-- WHAT THIS ADDS. In ui_pref_options() and ui_pref_defaults():
--   home_screen  ('default' + the key of every plain-route screen in the web navigation),  default 'default' = the role home the app opened before (2 Dec 2026)
-- ui_prefs_sanitize() reads the options list, so the dimension is accepted, validated, audited, defaulted and locked with no further code.
-- A value names a navigation key, not a path: a screen the person cannot open falls back in the app, exactly as before.
--
-- Idempotent in-place patch (as 0581, 0842 and 2774): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no setting key, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('home_screen' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'home_screen', ARRAY['default', 'my_work', 'daily_plan', 'inbox', 'approvals', 'workload', 'status_updates', 'dashboard', 'messages', 'sites', 'dismantle', 'procurement', 'gecol', 'hlc', 'permits_hse', 'incidents', 'lessons_learned', 'invoices', 'deliverables', 'tools_equipment', 'contract_boq', 'warranty_dlp', 'warehouse', 'quality', 'issues', 'risks', 'change_control', 'readiness', 'as_built', 'meetings', 'rf_design', 'acquisition', 'contractors', 'car_dispatcher', 'finance_hub', 'financial_advances', 'registers.custom', 'data_hub', 'templates', 'master_import', 'column_mapping', 'data_reset', 'recycle_bin', 'library.forms', 'library.archive', 'admin.users', 'admin.roles', 'admin.groups', 'admin.delegation', 'capacity', 'absence', 'timesheet', 'field', 'admin.matrix', 'admin.settings', 'admin.online', 'announcements', 'audit', 'logs.field_changes', 'admin.security_log', 'logs.system', 'logs.online', 'logs.alerts', 'logs.job_runs', 'logs.deployments', 'logs.activity_report', 'logs.integrity', 'logs.mail'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('home_screen' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "home_screen": "default"');
    EXECUTE def;
  END IF;
END $$;
