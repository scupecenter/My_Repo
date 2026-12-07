-- 1416 (m124, copy a record to other sites): reg_mark_copied(new record, source record, request id, reason).
-- WHY. A copy is made by the register's own create path (reg_save_record, as the caller), so rights, entry-holder rule, locks, scope, numbering checks and the
-- create audit all apply per copy. That function refuses data keys the register does not define, so the link to the source (`copied_from`, kept in the record
-- data, no new table: spec PR 1471) is written here, right after the create, by the same caller, on the record that caller just created.
-- Decisions (Instinct as tech lead, not owner answers): copied_from in the data, one extra audit row per copy (`register_record_copy`). Additive.
-- No permission, RLS, lock or workflow change: the function writes only `data.copied_from` of a record the caller created in this transaction family
-- (created_by = caller, version 1, state entry, no link yet), and only when the caller can see the source record.
CREATE OR REPLACE FUNCTION reg_mark_copied(p_new uuid, p_source uuid, p_request uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); n public.register_records%ROWTYPE; s public.register_records%ROWTYPE; link jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO n FROM public.register_records WHERE id = p_new FOR UPDATE;
  IF NOT FOUND OR n.created_by IS DISTINCT FROM actor OR n.version_no <> 1 OR n.state <> 'entry' OR n.data ? 'copied_from' THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  SELECT * INTO s FROM public.register_records WHERE id = p_source;
  IF NOT FOUND OR s.register_key <> n.register_key OR NOT public.app_region_check(s.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  link := jsonb_build_object('source_id', s.id, 'source_entity_id', s.entity_id, 'source_site_id', s.site_id, 'request_id', p_request, 'copied_at', clock_timestamp());
  UPDATE public.register_records SET data = data || jsonb_build_object('copied_from', link) WHERE id = p_new;
  PERFORM public.reg_audit('register_record_copy', p_new, NULL, jsonb_build_object('copied_from', link), nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN link;
END $$;

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'reg_mark_copied'
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;
