-- 202612311854_dom24_cancel_pending_movement (DOM-24): cancelling a
-- pending warehouse document now notifies its creator through the
-- unified notification engine; the web caller (useCancelMovement with
-- If-Match version, reason dialog on pending rows) lands in the same
-- carrier, so a wrong pending document no longer holds stock as
-- pending. Activation: Warehouse > Movements. Mirror byte-identical.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.wh_cancel_movement(p_id uuid, p_version integer, p_reason text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.wh_movements%ROWTYPE; rec public.register_records%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO m FROM public.wh_movements
   WHERE id = p_id AND public.app_region_read(is_global, region_id) FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object(
      'detail', 'The movement does not exist or is not visible to you.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> m.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF m.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Only a pending movement can be cancelled (it is ' || m.status || ').'));
  END IF;
  SELECT * INTO rec FROM public.register_records
   WHERE entity_id = m.entity_id AND state IN ('entry', 'in_review', 'in_approval')
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'The document has no open version.'));
  END IF;
  PERFORM public.reg_void_record(rec.id, rec.version, p_reason);
  -- DOM-24: notify the creator (not the canceller) with the reason.
  IF m.created_by IS NOT NULL AND m.created_by <> public.app_actor()
     AND to_regprocedure('public.notify_emit(uuid[],text,text,text,text,text,text,text,text,text)') IS NOT NULL THEN
    PERFORM public.notify_emit(ARRAY[m.created_by], 'warehouse_movement_cancelled',
      'Warehouse document cancelled: ' || coalesce(rec.data ->> 'doc_no', m.id::text),
      p_reason, '/warehouse?tab=movements', NULL, NULL, 'warehouse', 'title', NULL);
  END IF;
END $$;

DO $$
DECLARE r text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.wh_cancel_movement(uuid,integer,text) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.wh_cancel_movement(uuid,integer,text) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- DOM-24 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['wh_cancel_movement'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['wh_cancel_movement'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
