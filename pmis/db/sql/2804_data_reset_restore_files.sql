-- 2781_data_reset_restore_files: put back the stored files a project data reset moved to its quarantine (DAY1-21, quarantine with restore).
-- Mirror: db/sql/2781_data_reset_restore_files.sql (kept byte-identical). The contract of the reset is docs/ops/data-reset.md.
--
-- The reset never deletes a file: it moves it to <STORAGE_DIR>/.pre-reset-<stamp>. This adds the way back from Settings: a System Admin with a step-up and a reason
-- asks for the keys the request moved, the API moves each one back to its place (never over an existing file, never a delete), and the counts are audited.
-- No new table and no new role: the decided file outcomes of a request stay as they are (the guard never lets them change), the restore is recorded in the audit
-- log only. The database rows are put back from the archive (template upload) or the backup, as 0371 and the contract say.

-- Claim: the keys of the completed request that were moved, and its quarantine directory.
CREATE OR REPLACE FUNCTION admin_data_reset_files_restore_claim(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE who record; why text; r public.data_reset_requests; n bigint;
BEGIN
  SELECT * INTO who FROM public.data_reset_require_admin(true);
  why := public.data_reset_require_reason(p_reason, 3);
  IF public.data_reset_lock_held() THEN PERFORM public.data_reset_err(409, 'reset_running', 'A reset is running.'); END IF;
  SELECT * INTO r FROM public.data_reset_requests WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.data_reset_err(404, 'not_found', 'No such request.'); END IF;
  IF r.status <> 'completed' OR r.quarantine_dir IS NULL THEN
    PERFORM public.data_reset_err(409, 'invalid_transition', format('The request is %s: files are put back from a completed reset.', r.status));
  END IF;
  SELECT count(*) INTO n FROM public.data_reset_request_files f WHERE f.request_id = r.id AND f.outcome = 'moved';
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('data_reset_files_restore_begin', 'data_reset_request', r.id::text, NULL,
          jsonb_build_object('files', n, 'quarantine_dir', r.quarantine_dir), why, who.actor);
  RETURN jsonb_build_object('quarantine_dir', r.quarantine_dir,
    'keys', (SELECT coalesce(jsonb_agg(f.storage_key ORDER BY f.storage_key), '[]'::jsonb)
             FROM public.data_reset_request_files f WHERE f.request_id = r.id AND f.outcome = 'moved'));
END $$;

-- Record: what the API did, counts only ([{storage_key, outcome: restored | missing | refused, detail}]).
CREATE OR REPLACE FUNCTION admin_data_reset_files_restore_record(p_id uuid, p_results jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE who record; r public.data_reset_requests; res jsonb;
BEGIN
  SELECT * INTO who FROM public.data_reset_require_admin(false);
  SELECT * INTO r FROM public.data_reset_requests WHERE id = p_id;
  IF NOT FOUND OR r.status <> 'completed' THEN PERFORM public.data_reset_err(409, 'invalid_transition', 'The request is not a completed reset.'); END IF;
  IF p_results IS NULL OR jsonb_typeof(p_results) <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_results) e WHERE jsonb_typeof(e) <> 'object' OR e ->> 'outcome' NOT IN ('restored', 'missing', 'refused')
                OR jsonb_typeof(e -> 'storage_key') <> 'string') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/results', 'invalid', 'A list of {storage_key, outcome, detail}.')));
  END IF;
  res := jsonb_build_object(
    'restored', (SELECT count(*) FROM jsonb_array_elements(p_results) e WHERE e ->> 'outcome' = 'restored'),
    'missing', (SELECT count(*) FROM jsonb_array_elements(p_results) e WHERE e ->> 'outcome' = 'missing'),
    'refused', (SELECT count(*) FROM jsonb_array_elements(p_results) e WHERE e ->> 'outcome' = 'refused'));
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('data_reset_files_restored', 'data_reset_request', r.id::text, NULL, res || jsonb_build_object('quarantine_dir', r.quarantine_dir),
          'files put back from the quarantine', who.actor);
  RETURN res;
END $$;

-- Rights, as 0152 gave the family: OWNER pmis_definer, nothing for PUBLIC, execute for the app role only.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_data_reset_files_restore_claim(uuid,text)', 'admin_data_reset_files_restore_record(uuid,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
