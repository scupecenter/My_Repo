-- 4837_locks_open_site_workflow (contract 0.15.4837, U-09): the Open sites workflow setting is listed in locks_open as the kind 'site_workflow_open'. Mirror: apps/api/prisma/migrations/4837_locks_open_site_workflow/migration.sql (kept identical).
--
-- Additive. No table or data move, no new permission key, no role, no access widening. sites.workflow_locks stays the one place of the setting and
-- site_workflow_locks_set stays its only door (right, reason, step-up, audit unchanged); lock_set('site_workflow', site, NULL, locked, reason) already reaches it (4814).
--   locks_open (view, security invoker, same columns) gains one more kind: 'site_workflow_open' = a site whose sequencing locks are lifted (workflow_locks = false).
--     target = the site id, scope = the site code, reason / locked_by / locked_at = the workflow_locks_reason / _changed_by / _changed_at of the switch.
--     The view reads sites as the caller, so a person sees only the sites they can already read.
-- Data reset: unchanged (a view).
CREATE OR REPLACE VIEW locks_open WITH (security_invoker = true) AS
  SELECT 'register_record'::text AS kind, l.record_id::text AS target, l.register_key AS scope, l.reason, l.locked_by, l.locked_at FROM register_record_locks l WHERE l.unlocked_at IS NULL
  UNION ALL
  SELECT 'register_column', c.register_key || '.' || c.field_code, c.register_key, c.reason, c.locked_by, c.locked_at FROM register_column_locks c WHERE c.unlocked_at IS NULL
  UNION ALL
  SELECT e.target_kind, e.target_id::text, NULL, e.reason, e.locked_by, e.locked_at FROM entity_locks e WHERE e.unlocked_at IS NULL
  UNION ALL
  SELECT e.target_kind || '_column', e.target_kind || '.' || e.field_code, e.target_kind, e.reason, e.locked_by, e.locked_at FROM entity_column_locks e WHERE e.unlocked_at IS NULL
  UNION ALL
  SELECT 'site_workflow_open', s.id::text, s.site_code, s.workflow_locks_reason, s.workflow_locks_changed_by, s.workflow_locks_changed_at FROM sites s WHERE NOT s.workflow_locks;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON locks_open TO pmis_app;
  END IF;
END $$;
