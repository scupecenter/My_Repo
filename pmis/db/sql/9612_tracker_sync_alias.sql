-- 9612_tracker_sync_alias: SUPERSEDED by INT-01 (Wave 0). The stored kind stays `jira`;
-- renaming it to `tracker` here (before the teams/slack/zoom/google_meet/sharepoint/onedrive
-- kind migrations) replaced the allowed-kinds list with five kinds and disabled six
-- integrations on upgraded databases. This migration is now a deliberate no-op; the
-- ext_integration_kinds table, tracker->jira row mapping and table-driven doors land in
-- the last-ordered migration 9999996_ext_integration_kinds. Safe to repeat.
DO $$ BEGIN
  RAISE NOTICE '9612: jira kind kept (INT-01); see 9999996_ext_integration_kinds';
END $$;
