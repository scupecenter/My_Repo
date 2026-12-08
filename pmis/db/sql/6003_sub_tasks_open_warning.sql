-- 6003_sub_tasks_open_warning (I-3 stage 2, records review 2026-12-05; docs/specs/i3-typed-relations-dependencies.md section 6): the reviewer warning sub_tasks_open.
-- Mirror: apps/api/prisma/migrations/6003_sub_tasks_open_warning/migration.sql (kept byte-identical).
-- When a record is in review or in approval and it still has sub-tasks that are not done (6002, parent_kind = record), the reviewer warnings of the record gain
-- one warning: code sub_tasks_open, never blocking, with the count. Nothing is refused and no record or sub-task changes: the warning informs, the same way as
-- blocked_by_open (4208). It reads the sub-tasks of the record only for a caller who may read the record's region (app_region_read), as the sub-task list does.
-- The reviewer warnings are wrapped once (reg_warnings_pre_6003), so this applies before or after 4208 (each wrapper renames the function it finds).
-- Additive. SAFE TO REPEAT. No table, no permission key, no role or grant change beyond EXECUTE on the function this file replaces.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.record_sub_tasks_open_warnings(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records; n int;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR r.state NOT IN ('in_review', 'in_approval') OR NOT public.app_region_read(r.is_global, r.region_id) THEN RETURN '[]'::jsonb; END IF;
  SELECT count(*)::int INTO n FROM public.sub_tasks s
   WHERE s.parent_kind = 'record' AND s.record_entity_id = r.entity_id AND s.removed_at IS NULL AND s.state <> 'done';
  IF n = 0 THEN RETURN '[]'::jsonb; END IF;
  RETURN jsonb_build_array(jsonb_build_object('path', '/sub_tasks', 'code', 'sub_tasks_open',
    'message', CASE WHEN n = 1 THEN '1 sub-task of this record is still open.' ELSE n::text || ' sub-tasks of this record are still open.' END));
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.reg_warnings_pre_6003(uuid)') IS NULL THEN
    ALTER FUNCTION reg_warnings(uuid) RENAME TO reg_warnings_pre_6003;
    CREATE FUNCTION reg_warnings(p_record uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
      SELECT public.reg_warnings_pre_6003(p_record) || public.record_sub_tasks_open_warnings(p_record)
    $f$;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_sub_tasks_open_warnings(uuid)', 'reg_warnings_pre_6003(uuid)', 'reg_warnings(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reg_warnings(uuid) TO pmis_app;
  END IF;
END $$;
