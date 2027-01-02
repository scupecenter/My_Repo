-- 202701021326_optimistic_locking (contract 0.15.10463, C4-7): optimistic locking (version/ETag) generalised to every writer.
-- The real fix for lost updates on unlocked records. The governance lock freezes a record; this stops two writers of an
-- UNLOCKED record from silently overwriting each other. Additive. No table moves, no data moves, no access widening.
--   1. A version column on every write table of the lock domain (sites, external_parties, task_instances, snags,
--      document_slots, register_records, warehouse_items, wh_movements, daily_plans, daily_plan_rows), added only where it
--      does not exist yet, with a bump trigger (row_version_bump) that raises the version on every UPDATE — but only when
--      the writer did not already raise it, so writers that bump explicitly are never double-bumped. Sites, register
--      records and warehouse items already carry a version and an If-Match check on main; the trigger makes the version
--      move on every write even where a writer forgets to bump it.
--   2. row_version_check(table, id, version): the one check every writer calls — 412 precondition_failed with the current
--      version when the caller read a stale copy, silent when the versions match. row_version_etag(table, id) is the
--      current version for the ETag header. bulk_version_check(table, rows) reports the conflict per row for bulk writes
--      and imports, without touching a conflicting row.
--   3. Every writer adopts the same rule (the API helper is checkRowVersion in apps/api/src/common/row-version.ts, the web
--      hook is useVersionedSave): a PATCH/PUT sends the ETag it last read in If-Match; missing is 428, stale is 412 with
--      the current version and the current record. A 412 is audited (version_conflict) with the actor. The conflict dialog
--      shows both copies and keeps the draft; a reload or a manual merge follows, never a silent overwrite.
--   4. Connect writers (sync and import) pass the version and check it the same way; the bulk check is their door.
--   5. Data reset: no new table, nothing to classify.

-- The bump trigger: raise the version on every UPDATE, unless the writer already raised it.
CREATE OR REPLACE FUNCTION row_version_bump() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version IS NOT DISTINCT FROM OLD.version THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE tbl text;
BEGIN
  FOR tbl IN SELECT * FROM (VALUES
    ('sites'), ('external_parties'), ('task_instances'), ('snags'), ('document_slots'),
    ('register_records'), ('warehouse_items'), ('wh_movements'), ('daily_plans'), ('daily_plan_rows')
  ) v(t) LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'version') THEN
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN version integer NOT NULL DEFAULT 1', tbl);
      END IF;
      EXECUTE format('DROP TRIGGER IF EXISTS row_version_bump ON public.%I', tbl);
      EXECUTE format('CREATE TRIGGER row_version_bump BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.row_version_bump()', tbl);
    END IF;
  END LOOP;
END $$;

-- The one check every writer calls. p_version NULL means "any version" (the '*' If-Match); a missing row is a 404.
CREATE OR REPLACE FUNCTION row_version_check(p_table text, p_id uuid, p_version integer) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur integer;
BEGIN
  IF p_table NOT IN ('sites', 'external_parties', 'task_instances', 'snags', 'document_slots',
      'register_records', 'warehouse_items', 'wh_movements', 'daily_plans', 'daily_plan_rows') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/table', 'not_in_list', 'Unknown versioned table.')));
  END IF;
  EXECUTE format('SELECT version FROM public.%I WHERE id = $1', p_table) INTO cur USING p_id;
  IF cur IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The record changed since you read it. Reload and try again.',
      'current_version', cur));
  END IF;
  RETURN cur;
END $$;

CREATE OR REPLACE FUNCTION row_version_etag(p_table text, p_id uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur integer;
BEGIN
  IF p_table NOT IN ('sites', 'external_parties', 'task_instances', 'snags', 'document_slots',
      'register_records', 'warehouse_items', 'wh_movements', 'daily_plans', 'daily_plan_rows') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/table', 'not_in_list', 'Unknown versioned table.')));
  END IF;
  EXECUTE format('SELECT version FROM public.%I WHERE id = $1', p_table) INTO cur USING p_id;
  IF cur IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist.')); END IF;
  RETURN cur;
END $$;

-- The bulk door: for each row, the current version and whether it conflicts. Nothing is written here; the caller reports the
-- conflicting rows and writes only the clean ones. p_rows is [{id, version}].
CREATE OR REPLACE FUNCTION bulk_version_check(p_table text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r jsonb; cur integer; out jsonb := '[]'::jsonb;
BEGIN
  IF p_table NOT IN ('sites', 'external_parties', 'task_instances', 'snags', 'document_slots',
      'register_records', 'warehouse_items', 'wh_movements', 'daily_plans', 'daily_plan_rows') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/table', 'not_in_list', 'Unknown versioned table.')));
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of rows with id and version.')));
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    cur := NULL;
    EXECUTE format('SELECT version FROM public.%I WHERE id = $1', p_table) INTO cur USING (r ->> 'id')::uuid;
    out := out || jsonb_build_object('id', r ->> 'id', 'current_version', cur,
      'conflict', (cur IS NULL OR (r ->> 'version')::integer <> cur));
  END LOOP;
  RETURN out;
END $$;

DO $$
BEGIN
  ALTER FUNCTION row_version_bump() OWNER TO sham_definer;
  ALTER FUNCTION row_version_check(text, uuid, integer) OWNER TO sham_definer;
  ALTER FUNCTION row_version_etag(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION bulk_version_check(text, jsonb) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION row_version_bump(), row_version_check(text, uuid, integer), row_version_etag(text, uuid), bulk_version_check(text, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION row_version_bump(), row_version_check(text, uuid, integer), row_version_etag(text, uuid), bulk_version_check(text, jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION row_version_check(text, uuid, integer), row_version_etag(text, uuid), bulk_version_check(text, jsonb) TO sham_app;
  END IF;
END $$;
