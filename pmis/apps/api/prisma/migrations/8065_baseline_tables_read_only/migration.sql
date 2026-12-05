-- 8065 (F-3, owner decision relayed 2026-12-05): the baseline tables are written only through the baseline doors. No table, column, permission key, role or RLS change.
-- Mirror: db/sql/8065_baseline_tables_read_only.sql (kept byte-identical). The deployment step db/sql/app_grants.sql carries the same line (the convention of 0014, 0015).
--
-- baseline_versions and baseline_entries (0001) gave the application role plain INSERT/UPDATE/DELETE. Since 8024 and 8061 every write goes through
-- baseline_create_draft, bl_entry_core (via baseline_entry_save), baseline_approve and mi_apply_run, all SECURITY DEFINER owned by pmis_definer with the reason and audit.
-- This narrows pmis_app to SELECT (the site page, Site Master, the variance and the dashboard read them). Definer rights (8024) are unchanged.
-- Existing rows are untouched.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON baseline_versions, baseline_entries FROM pmis_app;
  END IF;
END $$;
