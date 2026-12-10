-- ---------------------------------------------------------------------------------------------------------------------
-- 9774_bi_dataset_changed_readd: re-adds the bi_dataset_changed outbound event kind after main's 5066 rebuild.
-- Mirror: db/sql/9774_bi_dataset_changed_readd.sql (kept identical to prisma/migrations/9774_bi_dataset_changed_readd/migration.sql).
-- 1841 adds bi_dataset_changed on top of the full 5066 catalog, but in merged numeric order main's 5066_chat_webhook runs
-- later and rebuilds outbound_event_kinds() with its own 16 kinds, dropping bi_dataset_changed on fresh builds. This
-- migration runs above 5066 and restores the union: main's 16 kinds plus bi_dataset_changed (17). Re-runnable by shape
-- (CREATE OR REPLACE); tighten-only: no table, no grant change beyond the function's own ownership block.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION outbound_event_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved',
               'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted',
               'approval_due', 'sla_escalation', 'bi_dataset_changed']::text[]
$$;

DO $$
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', 'outbound_event_kinds()');
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', 'outbound_event_kinds()');
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', 'outbound_event_kinds()');
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_feed_applied', 'workflow', NULL,
        jsonb_build_object('event_kind', 'bi_dataset_changed', 'repair', 'readd_after_5066'),
        'BI dataset-changed event kind re-added above main 5066 (migration 9774).');
