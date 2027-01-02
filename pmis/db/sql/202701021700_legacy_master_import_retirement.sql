-- 202701021700: retire the legacy unsigned Excel workbook import (owner decision 2027-01-02).
-- Signed system templates (TPL-*) are the only import path: the system alone creates the
-- structure, the workflow and the downloadable template; an import carries data values only.
-- Zero-loss: no table, row or history is deleted and no applied migration is edited. Only the
-- legacy doors (mi_* functions, the free-value intake staging doors) are removed, the RLS
-- policies that called mi_can_use() become System-Admin-only reads of the kept history, and
-- imp_upload_step loses its legacy branch. Client-setup free-header migration import stays
-- initial-setup only: initial_setup_complete closes it, signed templates are the recurring path.

-- 1. Client setup: initial-setup flag in the config defaults and its admin door.
--    max_rows 0 = no row cap (owner no-limit ruling 2027-01-02); an admin may still
--    set a positive cap in Settings, and the Excel-security sheet bound stays a
--    separate configurable safety guard.
CREATE OR REPLACE FUNCTION client_setup_mig_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'client.migration_import';
  RETURN '{"enabled": false, "allowed_entities": ["sites", "users", "companies", "document_types"], "max_rows": 0, "max_file_mb": 10, "duplicate_policy": "skip", "allow_update_existing": false, "require_reason": true, "allow_undo": true, "default_region_code": null, "notify_on_complete": false, "initial_setup_complete": false}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_setup_migration(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; e text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) k WHERE k NOT IN
       ('enabled', 'allowed_entities', 'max_rows', 'max_file_mb', 'duplicate_policy', 'allow_update_existing', 'require_reason', 'allow_undo', 'default_region_code', 'notify_on_complete', 'initial_setup_complete')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown or missing settings.')));
  END IF;
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' OR jsonb_typeof(p_value -> 'allow_update_existing') <> 'boolean'
     OR jsonb_typeof(p_value -> 'require_reason') <> 'boolean' OR jsonb_typeof(p_value -> 'allow_undo') <> 'boolean'
     OR jsonb_typeof(p_value -> 'notify_on_complete') <> 'boolean'
     OR (p_value ? 'initial_setup_complete' AND jsonb_typeof(p_value -> 'initial_setup_complete') <> 'boolean') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The switches must be true or false.')));
  END IF;
  IF jsonb_typeof(p_value -> 'allowed_entities') <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allowed_entities', 'invalid', 'A list of entities.')));
  END IF;
  FOR e IN SELECT jsonb_array_elements_text(p_value -> 'allowed_entities') LOOP
    IF e NOT IN ('sites', 'users', 'companies', 'document_types') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allowed_entities', 'invalid', 'sites, users, companies or document_types.')));
    END IF;
  END LOOP;
  IF (p_value ->> 'max_rows') !~ '^[0-9]+$' OR (p_value ->> 'max_rows')::integer NOT BETWEEN 0 AND 50000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_rows', 'invalid', '0 (no cap) to 50000.')));
  END IF;
  IF (p_value ->> 'max_file_mb') !~ '^[0-9]+$' OR (p_value ->> 'max_file_mb')::integer NOT BETWEEN 1 AND 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_file_mb', 'invalid', 'Between 1 and 50.')));
  END IF;
  IF coalesce(p_value ->> 'duplicate_policy', '') NOT IN ('skip', 'update', 'fail') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate_policy', 'invalid', 'skip, update or fail.')));
  END IF;
  IF p_value -> 'default_region_code' IS NOT NULL AND jsonb_typeof(p_value -> 'default_region_code') NOT IN ('string', 'null') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_region_code', 'invalid', 'A region code or null.')));
  END IF;
  IF nullif(btrim(coalesce(p_value ->> 'default_region_code', '')), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.regions WHERE code = btrim(p_value ->> 'default_region_code')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_region_code', 'unknown_region', 'This region does not exist.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('client.migration_import', public.client_setup_mig_cfg(), '10870: Client Setup migration/import.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'client.migration_import' FOR UPDATE;
  cur := public.client_setup_settings_json('client.migration_import');
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value || jsonb_build_object('default_region_code', nullif(btrim(coalesce(p_value ->> 'default_region_code', '')), '')),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'client.migration_import';
  res := public.client_setup_settings_json('client.migration_import');
  PERFORM public.log_audit_write('client_setup_migration_settings_update', 'setting', 'client.migration_import', cur, res, btrim(p_reason));
  RETURN res;
END $$;

-- 2. imp_upload_step without the legacy branch (signed template uploads unchanged).
CREATE OR REPLACE FUNCTION imp_upload_step(p_upload uuid, p_chunk integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); u public.import_uploads%ROWTYPE; unit jsonb; n int; chunk int := public.imp_upload_chunk_rows(p_chunk); slice jsonb; res jsonb; r jsonb; bid uuid; j jsonb;
  hw jsonb; sctx jsonb; plan jsonb; tid text; ver int; cs text; v_kind text; total int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.import_uploads WHERE id = p_upload FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.import_uploads WHERE id = p_upload) THEN RETURN jsonb_build_object('upload_id', p_upload, 'state', 'busy'); END IF;
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The upload does not exist.'));
  END IF;
  IF u.actor_id <> actor THEN
    RAISE EXCEPTION 'only the person who uploaded the file continues its staging' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF u.state <> 'running' THEN RETURN public.imp_upload_json(p_upload) -> 'progress'; END IF;
  IF u.hw_reason IS NOT NULL THEN hw := jsonb_build_object('reason', u.hw_reason); END IF;
  unit := u.units -> u.pos;
  IF unit IS NULL THEN
    PERFORM public.imp_upload_close(p_upload, 'done', NULL, NULL, NULL);
    RETURN public.imp_upload_json(p_upload) -> 'progress';
  END IF;
  v_kind := CASE WHEN unit ->> 'kind' = 'single' THEN unit ->> 'batch_kind' ELSE unit ->> 'kind' END;
  total := jsonb_array_length(coalesce(unit -> 'rows', '[]'::jsonb));

  IF v_kind = 'stream' THEN
    -- a stream unit: its checks with its first rows, then chunks of rows, then the batch (the same functions as imp_stage_stream_batch)
    IF unit ->> 'kind' = 'single' THEN
      plan := unit -> 'plan'; tid := u.template_id; ver := (plan ->> 'version')::int; cs := plan ->> 'checksum';
    ELSE
      tid := unit ->> 'template_id'; ver := (unit ->> 'version')::int; cs := NULL;
    END IF;
    sctx := u.ctx;
    IF sctx IS NULL THEN
      BEGIN
        sctx := public.imp_stream_open(tid, ver, cs, CASE WHEN unit ->> 'kind' = 'single' THEN u.task_id END, u.mode, CASE WHEN unit ->> 'kind' = 'single' THEN hw END);
      EXCEPTION WHEN others THEN
        j := public.imp_wf_json(SQLERRM);
        IF j IS NULL THEN RAISE; END IF;
        IF unit ->> 'kind' = 'stream' AND j ->> 'code' = 'template_rejected' THEN
          UPDATE public.import_uploads SET skipped = skipped || jsonb_build_array(jsonb_build_object('sheet', 'Master', 'kind', 'stream', 'ref', unit ->> 'ref',
              'reason', j -> 'extra' ->> 'reason', 'detail', j -> 'extra' ->> 'detail')),
            pos = pos + 1, row_pos = 0, partial = NULL, ctx = NULL, unit_rows_done = unit_rows_done + total, chunks = chunks + 1, heartbeat_at = clock_timestamp() WHERE id = p_upload;
        ELSIF unit ->> 'kind' = 'single' THEN
          UPDATE public.import_uploads SET unit_rows_done = unit_rows_done + total, chunks = chunks + 1 WHERE id = p_upload;
          PERFORM public.imp_upload_close(p_upload, 'failed', j ->> 'code', j -> 'extra' ->> 'reason', coalesce(j -> 'extra' ->> 'detail', public.imp_wf_message(j, 'The file is not accepted.')));
          RETURN public.imp_upload_json(p_upload) -> 'progress';
        ELSE
          RAISE;
        END IF;
        IF u.pos + 1 >= u.units_total THEN PERFORM public.imp_upload_close(p_upload, 'done', NULL, NULL, NULL); END IF;
        RETURN public.imp_upload_json(p_upload) -> 'progress';
      END;
    END IF;
    SELECT coalesce(jsonb_agg(e ORDER BY o), '[]'::jsonb) INTO slice FROM jsonb_array_elements(unit -> 'rows') WITH ORDINALITY AS t(e, o) WHERE o > u.row_pos AND o <= u.row_pos + chunk;
    n := jsonb_array_length(slice);
    res := coalesce(u.partial, '[]'::jsonb) || public.imp_stream_eval(sctx, slice, u.mode, CASE WHEN unit ->> 'kind' = 'single' THEN 'Data' ELSE 'Master' END);
    IF u.row_pos + n < total THEN
      UPDATE public.import_uploads SET row_pos = row_pos + n, partial = res, ctx = sctx, unit_rows_done = unit_rows_done + n, chunks = chunks + 1, heartbeat_at = clock_timestamp() WHERE id = p_upload;
      RETURN public.imp_upload_json(p_upload) -> 'progress';
    END IF;
    IF unit ->> 'kind' = 'single' THEN
      bid := public.imp_stream_close(sctx, res, u.file_name, u.file_sha256, NULL, 'template', 'Data', u.mode, hw, u.task_id);
      PERFORM public.imp_batch_post(bid, u.template_id, plan);
    ELSE
      bid := public.imp_stream_close(sctx, res, u.file_name, u.file_sha256, u.id, 'master_template', 'Master', u.mode, NULL, NULL);
      IF bid IS NOT NULL THEN UPDATE public.import_batches SET file_template_version = u.file_template_version WHERE id = bid AND u.file_template_version IS NOT NULL; END IF;
    END IF;
    IF bid IS NOT NULL THEN
      r := jsonb_build_object('id', bid, 'sheet', CASE WHEN unit ->> 'kind' = 'single' THEN 'Data' ELSE 'Master' END, 'kind', 'stream', 'ref', coalesce(unit ->> 'ref', u.stream_code),
        'template_id', tid);
    END IF;
    UPDATE public.import_uploads SET batches = CASE WHEN r IS NULL THEN batches ELSE batches || jsonb_build_array(r) END, pos = pos + 1, row_pos = 0, partial = NULL, ctx = NULL,
      unit_rows_done = unit_rows_done + n, chunks = chunks + 1, heartbeat_at = clock_timestamp() WHERE id = p_upload;
    IF bid IS NULL AND unit ->> 'kind' = 'single' THEN
      PERFORM public.imp_upload_close(p_upload, 'failed', 'empty', NULL, 'No cell of the file can be entered: the values are in columns GSDN Workspace does not read.');
    ELSIF u.pos + 1 >= u.units_total THEN
      PERFORM public.imp_upload_close(p_upload, 'done', NULL, NULL, NULL);
    END IF;
    RETURN public.imp_upload_json(p_upload) -> 'progress';
  END IF;

  -- a register sheet, a skipped sheet of an Excel workbook file, or a register or New sites file: one transaction
  IF unit ->> 'kind' = 'single' THEN
    plan := unit -> 'plan';
    BEGIN
      IF v_kind = 'sites' THEN
        bid := public.imp_stage_site_batch(u.template_id, (plan ->> 'version')::int, plan ->> 'checksum', u.file_name, u.file_sha256, unit -> 'rows');
      ELSE
        bid := public.imp_stage_register_batch(u.template_id, (plan ->> 'version')::int, plan ->> 'checksum', u.file_name, u.file_sha256, u.task_id, unit -> 'rows');
      END IF;
      PERFORM public.imp_batch_post(bid, u.template_id, plan);
    EXCEPTION WHEN others THEN
      j := public.imp_wf_json(SQLERRM);
      IF j IS NULL THEN RAISE; END IF;
      UPDATE public.import_uploads SET unit_rows_done = unit_rows_done + total, chunks = chunks + 1 WHERE id = p_upload;
      PERFORM public.imp_upload_close(p_upload, 'failed', j ->> 'code', j -> 'extra' ->> 'reason', coalesce(j -> 'extra' ->> 'detail', public.imp_wf_message(j, 'The file is not accepted.')));
      RETURN public.imp_upload_json(p_upload) -> 'progress';
    END;
    UPDATE public.import_uploads SET batches = batches || jsonb_build_array(jsonb_build_object('id', bid, 'sheet', 'Data', 'kind', v_kind, 'ref', coalesce(u.register_key, u.entity), 'template_id', u.template_id)),
      pos = pos + 1, unit_rows_done = unit_rows_done + total, chunks = chunks + 1, heartbeat_at = clock_timestamp() WHERE id = p_upload;
  ELSE
    r := public.imp_master_unit(unit, u.file_name, u.file_sha256, u.mode, 'master_template', u.id, NULL, u.file_template_version);
    UPDATE public.import_uploads SET batches = CASE WHEN r ? 'batch' THEN batches || jsonb_build_array(r -> 'batch') ELSE batches END,
      skipped = CASE WHEN r ? 'skipped' THEN skipped || jsonb_build_array(r -> 'skipped') ELSE skipped END,
      pos = pos + 1, unit_rows_done = unit_rows_done + total, chunks = chunks + 1, heartbeat_at = clock_timestamp() WHERE id = p_upload;
  END IF;
  IF u.pos + 1 >= u.units_total THEN PERFORM public.imp_upload_close(p_upload, 'done', NULL, NULL, NULL); END IF;
  RETURN public.imp_upload_json(p_upload) -> 'progress';
END $$;

-- 3. History tables stay; their read policies no longer call the removed door.
DROP POLICY IF EXISTS rls_select ON public.master_reconciliation_runs;
DROP POLICY IF EXISTS rls_select ON public.master_reconciliation_rows;
DROP POLICY IF EXISTS rls_select ON public.master_reconciliation_diffs;
CREATE POLICY rls_select ON public.master_reconciliation_runs FOR SELECT
  USING (coalesce(public.app_actor_is_system_admin(), false));
CREATE POLICY rls_select ON public.master_reconciliation_rows FOR SELECT
  USING (coalesce(public.app_actor_is_system_admin(), false) AND (region_id IS NULL OR public.app_region_check(region_id)));
CREATE POLICY rls_select ON public.master_reconciliation_diffs FOR SELECT
  USING (coalesce(public.app_actor_is_system_admin(), false) AND (region_id IS NULL OR public.app_region_check(region_id)));

-- 4. Remove every legacy door: all mi_* functions and the free-value intake staging doors.
--    intake_forms* (public forms) are a different feature and stay.
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.proname LIKE 'mi\_%' ESCAPE '\' OR p.proname IN ('intake_queue', 'intake_stage', 'intake_decide'))
  LOOP
    EXECUTE 'DROP FUNCTION IF EXISTS ' || f.sig::text || ' CASCADE';
  END LOOP;
END $$;

-- 4b. max_rows 0 = no cap in the preview door too (patched in place, idempotent;
--     the stored seeded 5000 becomes 0, an admin-set positive cap stays adjustable).
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.client_setup_preview_run(text,text,text,text,jsonb,jsonb,text)'::regprocedure);
  IF position('max_rows_zero_unlimited_20270102' IN def) = 0 THEN
    a := 'IF jsonb_array_length(p_rows) > (cfg ->> ''max_rows'')::integer THEN';
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'client_setup_preview_run: the max_rows anchor was not found'; END IF;
    def := replace(def, a,
      'IF (cfg ->> ''max_rows'')::integer > 0 AND jsonb_array_length(p_rows) > (cfg ->> ''max_rows'')::integer THEN -- max_rows_zero_unlimited_20270102');
    EXECUTE def;
  END IF;
END $$;
UPDATE public.settings SET value = jsonb_set(value, '{max_rows}', '0'::jsonb)
 WHERE key = 'client.migration_import' AND value ->> 'max_rows' = '5000';

-- 5. Settings: drop the legacy switches/keys from stored values (defaults no longer carry them).
UPDATE public.settings SET value = value - 'master_import_enabled'
 WHERE key = 'document_engine' AND value ? 'master_import_enabled';
UPDATE public.settings SET value = jsonb_set(value, '{data_hub,default_view}',
         (value #> '{data_hub,default_view}') - 'master_import')
 WHERE key = 'ui.features' AND value #> '{data_hub,default_view}' ? 'master_import';
DELETE FROM public.settings WHERE key = 'master_import.max_rows';

-- 6. Audit the retirement once.
INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'legacy_master_import_retired', 'system', NULL,
       jsonb_build_object('date', '2027-01-02', 'signed_templates_only', true),
       'Owner decision 2027-01-02: signed system templates are the only import path'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'legacy_master_import_retired');
