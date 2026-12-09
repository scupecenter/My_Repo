-- 4012_ops_limits_copy_caps (hardcoded-constants sweep, owner decision 2026-12-04): the assignment-copy and import-note caps join the
-- operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes until a System
-- Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4012_ops_limits_copy_caps.sql (kept identical to prisma/migrations/4012_ops_limits_copy_caps/migration.sql).
--
--   assignments.max_copy_rows  (1000, 100..10000): live assignments read in one assignment copy (assignments.service.ts wrote 1000).
--   master_import.note_cells   (25, 5..200):       noted cells listed per sheet in the master-import answer (register-sheets.ts wrote 25).
--
-- The caps are enforced by the API (the numbers were never in SQL). ops_limits_catalogue() is an accumulating function, so it is patched in
-- place from its live definition; the patch refuses to run if the start of the list is not found exactly once. Idempotent. No table, no permission.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('assignments.max_copy_rows' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''assignments.max_copy_rows'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 1000, ''min'', 100, ''max'', 10000),'
    || E'\n    jsonb_build_object(''key'', ''master_import.note_cells'', ''group'', ''rows'', ''unit'', ''entries'', ''default'', 25, ''min'', 5, ''max'', 200),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_copy_caps_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('assignments.max_copy_rows', 'master_import.note_cells'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the assignment-copy and import-note caps join Settings > Security > Limits (migration 4012).');
