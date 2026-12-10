-- 9475_record_relations_reset_coverage: data reset coverage for record_relations (4207) and relation_shift_proposals (4209).
-- Mirror: db/sql/9475_record_relations_reset_coverage.sql (kept identical to prisma/migrations/9475_record_relations_reset_coverage/migration.sql).
--
-- record_relations is DELETE: a typed relation is record data and goes with its from record. relation_shift_proposals is a journal (LOG): a reset leaves it as it is.
-- Both tables come from the relations stack (4207, 4209). This migration is safe in either order: each step runs only when its table exists, and every patch is
-- idempotent and exactly-one-hit (the stored text of data_reset_plan() and data_reset_core() is patched in place, never rebuilt from an old base), so the same
-- change in 4207 / 4209 and here never doubles a row. The doc rows are in docs/ops/data-reset.md and the application role has no right on either table
-- (app_grants.sql, both roles named, guarded by to_regclass so main without the stack still loads).

DO $$
DECLARE def text; anchor text; hits int; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0; r record;
BEGIN
  IF to_regclass('public.record_relations') IS NOT NULL THEN
    -- 1. the plan row (delete, the parts of the from record)
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''record_relations''' IN def) = 0 THEN
      anchor := '(''notifications'', ''delete'', ''notifications'',';
      hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
      IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one notifications row to patch, found %', hits; END IF;
      EXECUTE replace(def, anchor, '(''record_relations'', ''delete'', ''*'', ''coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.from_entity), ''''{}''''::text[])''),' || chr(10) || '    ' || anchor);
    END IF;
    -- 2. the delete order of data_reset_core lists every table once: record_relations only points at register_definitions (kept), so it goes with the baselines
    FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
      def := pg_get_functiondef(r.oid);
      IF position(marker IN def) > 0 THEN
        hit := hit + 1;
        IF position('''record_relations'',' IN def) = 0 THEN
          EXECUTE regexp_replace(def, marker, '''record_relations'', ' || marker);
        END IF;
      END IF;
    END LOOP;
    IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, DELETE ON public.record_relations TO pmis_reset_owner; END IF;
  END IF;

  IF to_regclass('public.relation_shift_proposals') IS NOT NULL THEN
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''relation_shift_proposals''' IN def) = 0 THEN
      anchor := '(''job_runs'', ''log'')';
      hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
      IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one job_runs log row to patch, found %', hits; END IF;
      EXECUTE replace(def, anchor, '(''job_runs'', ''log''), (''relation_shift_proposals'', ''log'')');
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.relation_shift_proposals TO pmis_reset_owner; END IF;
  END IF;
END $$;
