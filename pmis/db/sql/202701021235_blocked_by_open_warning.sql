-- Typed record relations, stage 1b (records review 2026-12-05, gap I-3; docs/plans/2026-12-05-record-relations.md): the reviewer warning blocked_by_open.
-- When a record is in review or in approval and another record that blocks it (a relation of a blocking type, 4207) is still open (entry, in review or in
-- approval), the reviewer warnings of the record gain one warning per open blocker: code blocked_by_open, never blocking, and only for a blocker the caller
-- may view. Nothing is refused and no record changes: the warning informs. The reviewer warnings are wrapped once (reg_warnings_pre_4208).
-- Additive. SAFE TO REPEAT. Mirror: apps/api/prisma/migrations/202701021235_blocked_by_open_warning/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION record_blocked_by_open_warnings(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records; w jsonb := '[]'::jsonb; x record; bkeys text[]; regs int[];
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR r.state NOT IN ('in_review', 'in_approval') OR NOT public.app_region_read(r.is_global, r.region_id) THEN RETURN w; END IF;
  SELECT coalesce(array_agg(t ->> 'key'), ARRAY[]::text[]) INTO bkeys FROM jsonb_array_elements(public.record_relation_types_json() -> 'types') t WHERE (t ->> 'blocking')::boolean;
  FOR x IN
    SELECT q.from_register, o.is_global, o.region_id, o.state, (SELECT s.site_code FROM public.sites s WHERE s.id = o.site_id) AS site_code,
           (SELECT d.name_en FROM public.register_definitions d WHERE d.register_key = q.from_register) AS reg_name
    FROM public.record_relations q
    JOIN public.register_records o ON o.entity_id = q.from_entity AND o.register_key = q.from_register AND o.is_current
    WHERE q.to_entity = r.entity_id AND q.relation_type = ANY (bkeys) AND o.state IN ('entry', 'in_review', 'in_approval')
    ORDER BY q.created_at, q.id
  LOOP
    regs := public.wf_actor_regions(x.from_register, 'view');
    CONTINUE WHEN regs IS NOT NULL AND NOT (x.is_global OR x.region_id = ANY (regs));
    w := w || jsonb_build_array(jsonb_build_object('path', '/relations', 'code', 'blocked_by_open',
      'message', 'Blocked by an open record: ' || coalesce(x.reg_name, x.from_register) || coalesce(' (' || x.site_code || ')', '') || ', now ' || x.state || '.'));
  END LOOP;
  RETURN w;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.reg_warnings_pre_4208(uuid)') IS NULL THEN
    ALTER FUNCTION reg_warnings(uuid) RENAME TO reg_warnings_pre_4208;
    CREATE FUNCTION reg_warnings(p_record uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
      SELECT public.reg_warnings_pre_4208(p_record) || public.record_blocked_by_open_warnings(p_record)
    $f$;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_blocked_by_open_warnings(uuid)', 'reg_warnings_pre_4208(uuid)', 'reg_warnings(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION reg_warnings(uuid) TO sham_app;
  END IF;
END $$;
