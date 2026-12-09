-- 1060 (DI-11, contract 0.15.1060): fix a refused row of a register upload in the preview, before the upload is sent. Additive: one definer function, no table, no
-- permission key. The uploader (only) gives the corrected cells of one refused row of a batch that has not been sent; the row is checked again by the SAME function
-- as the file (imp_stage_register_row, with the regions the uploader holds now) and replaced in the batch. Nothing is sent, decided or created here, and the audit
-- row names the cells, never the values.
CREATE OR REPLACE FUNCTION imp_fix_batch_row(p_batch uuid, p_row uuid, p_patch jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); b public.import_batches%ROWTYPE; r public.import_batch_rows%ROWTYPE; d public.template_definitions%ROWTYPE; v public.template_versions%ROWTYPE;
  kept jsonb; patched text[];
  rd public.register_definitions%ROWTYPE; errs jsonb := '[]'::jsonb; k text; el jsonb; res jsonb; cells text[] := ARRAY[]::text[]; dup int;
  r_import int[]; r_view int[]; r_create int[]; r_edit int[]; pdata jsonb := coalesce(p_patch -> 'data', '{}'::jsonb); pcustom jsonb := coalesce(p_patch -> 'custom', '{}'::jsonb);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND OR NOT public.imp_batch_visible(p_batch) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The batch does not exist or is not visible to you.')); END IF;
  IF b.uploaded_by <> actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the person who uploaded the file can correct its rows.')); END IF;
  IF b.status <> 'validated' OR b.source <> 'template' OR b.register_key IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Rows are corrected before the upload is sent, in a register upload.'));
  END IF;
  SELECT * INTO r FROM public.import_batch_rows WHERE id = p_row AND batch_id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The row does not exist in this batch.')); END IF;
  IF r.action <> 'error' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a refused row is corrected.')); END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN errs := errs || public.reg_err_item('/patch', 'invalid', 'The corrected cells are an object.'); END IF;
  IF jsonb_typeof(pdata) <> 'object' OR jsonb_typeof(pcustom) <> 'object' THEN errs := errs || public.reg_err_item('/patch', 'invalid', 'data and custom are objects.'); END IF;
  IF jsonb_array_length(errs) = 0 THEN
    FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
      IF k NOT IN ('data', 'custom', 'site_code', 'record_type') THEN errs := errs || public.reg_err_item('/patch/' || left(k, 40), 'invalid', 'Unknown part of the row.'); END IF;
    END LOOP;
    IF (SELECT count(*) FROM jsonb_object_keys(pdata)) + (SELECT count(*) FROM jsonb_object_keys(pcustom)) > 60 THEN errs := errs || public.reg_err_item('/patch', 'invalid', 'At most 60 cells at once.'); END IF;
  END IF;
  IF coalesce(char_length(btrim(p_reason)), 0) < 3 THEN errs := errs || public.reg_err_item('/reason', 'required', 'A reason is required.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  SELECT * INTO v FROM public.template_versions WHERE id = b.template_version_id;
  SELECT * INTO d FROM public.template_definitions WHERE id = v.template_def_id;
  SELECT * INTO rd FROM public.register_definitions WHERE register_key = b.register_key AND is_active AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('template_rejected', jsonb_build_object('reason', 'template_unknown_or_inactive', 'detail', 'The register of this template is not available.')); END IF;
  r_import := public.wf_actor_regions('templates', 'import');
  r_view := public.wf_actor_regions(rd.module_key, 'view');
  r_create := public.wf_actor_regions(rd.module_key, 'create');
  r_edit := public.wf_actor_regions(rd.module_key, 'edit');
  IF (r_import IS NOT NULL AND cardinality(r_import) = 0) OR (r_view IS NOT NULL AND cardinality(r_view) = 0)
     OR (r_create IS NOT NULL AND cardinality(r_create) = 0 AND r_edit IS NOT NULL AND cardinality(r_edit) = 0) THEN
    PERFORM public.wf_err('template_rejected', jsonb_build_object('reason', 'import_not_allowed', 'detail', 'You may not import into this register.'));
  END IF;

  el := jsonb_build_object('row_no', r.row_no, 'sheet', r.sheet,
    'site_code', coalesce(nullif(btrim(p_patch ->> 'site_code'), ''), r.site_code),
    'record_type', coalesce(nullif(btrim(p_patch ->> 'record_type'), ''), r.record_type),
    'record_id', r.matched_entity_id::text,
    'data', coalesce(r.payload -> 'raw', r.payload -> 'data', '{}'::jsonb) || pdata, 'custom', coalesce(r.payload -> 'raw_custom', r.payload -> 'custom', '{}'::jsonb) || pcustom);
  res := public.imp_stage_register_row(d.register_key, d.match_keys, v.columns, el, b.site_id, d.custom_entity, r_view, r_import, r_create, r_edit);
  IF res ->> 'key' IS NOT NULL AND res ->> 'action' <> 'error' THEN
    SELECT count(*) INTO dup FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.id <> p_row AND x.row_key = res ->> 'key' AND x.action IN ('create', 'update');
    IF dup > 0 THEN
      res := res || jsonb_build_object('action', 'error', 'diff', '{}'::jsonb, 'decision', 'pending', 'hold_reason', NULL,
        'errors', coalesce(res -> 'errors', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('code', 'duplicate_in_file', 'message', 'Another row of this file is the same record.')));
    END IF;
  END IF;
  -- a cell of the row that is still refused (for example a date that could not be read) stays an error until its own cell is corrected
  SELECT coalesce(array_agg(q.k), ARRAY[]::text[]) INTO patched FROM (SELECT jsonb_object_keys(pdata) AS k UNION SELECT jsonb_object_keys(pcustom)
    UNION SELECT x FROM unnest(ARRAY['site_code', 'record_type']) x WHERE p_patch ? x) q;
  SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO kept FROM jsonb_array_elements(coalesce(r.errors, '[]'::jsonb)) e
   WHERE e ->> 'field' IS NOT NULL AND NOT (e ->> 'field' = ANY(patched))
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(res -> 'errors', '[]'::jsonb)) y WHERE y ->> 'field' = e ->> 'field' AND y ->> 'code' = e ->> 'code');
  IF jsonb_array_length(kept) > 0 THEN
    res := res || jsonb_build_object('action', 'error', 'diff', '{}'::jsonb, 'decision', 'pending', 'hold_reason', NULL, 'errors', coalesce(res -> 'errors', '[]'::jsonb) || kept);
  END IF;
  UPDATE public.import_batch_rows SET site_code = res ->> 'site_code', region_id = (res ->> 'region_id')::int, target_id = (res ->> 'matched_entity_id')::uuid, action = res ->> 'action',
    payload = res -> 'payload', diff = res -> 'diff', errors = res -> 'errors', decision = res ->> 'decision', row_key = res ->> 'key', site_id = (res ->> 'site_id')::uuid,
    record_type = res ->> 'record_type', matched_entity_id = (res ->> 'matched_entity_id')::uuid, base_record_id = (res ->> 'base_record_id')::uuid, hold_reason = res ->> 'hold_reason'
  WHERE id = p_row;
  UPDATE public.import_batches SET rows_error = (SELECT count(*) FROM public.import_batch_rows WHERE batch_id = p_batch AND action = 'error') WHERE id = p_batch;
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO cells FROM (SELECT jsonb_object_keys(pdata) AS x UNION SELECT jsonb_object_keys(pcustom)) q;
  PERFORM public.log_audit_write('import_batch.row_fix', 'import_batch_row', p_row::text, NULL,
    jsonb_build_object('batch_id', p_batch, 'row_no', r.row_no, 'cells', to_jsonb(cells), 'action', res ->> 'action', 'errors', jsonb_array_length(coalesce(res -> 'errors', '[]'::jsonb))), btrim(p_reason));
  RETURN jsonb_build_object('id', p_row, 'row_no', r.row_no, 'action', res ->> 'action', 'errors', coalesce(res -> 'errors', '[]'::jsonb), 'diff', coalesce(res -> 'diff', '{}'::jsonb));
END $$;

DO $$
BEGIN
  ALTER FUNCTION imp_fix_batch_row(uuid,uuid,jsonb,text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION imp_fix_batch_row(uuid,uuid,jsonb,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION imp_fix_batch_row(uuid,uuid,jsonb,text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION imp_fix_batch_row(uuid,uuid,jsonb,text) TO pmis_app; END IF;
END $$;

-- The staged payload of a row holds only the CLEANED values, and a refused row has none at all (a cell that the cleaning
-- refuses raises, and the row's cleaned data comes out empty). A correction would then re-check the patched cell alone and
-- lose every other cell of the row. So imp_stage_register_row is patched in place (from the stored text, asserted,
-- idempotent): the payload it returns also keeps the row's RAW values under 'raw' and 'raw_custom', and imp_fix_batch_row
-- above merges the corrected cells into the raw row, so the re-check sees the whole row exactly as the file gave it. Rows
-- staged before this patch have no raw copy and fall back to the cleaned values. Nothing the sender reads changes: the
-- 'data' and 'custom' of the payload stay the cleaned values.
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure);
  IF position('raw_custom' IN def) = 0 THEN
    n := E'    \'payload\', jsonb_build_object(\'data\', clean, \'custom\', cclean), \'region_id\', region, \'site_id\', s.id, \'site_code\', coalesce(s.site_code, scode),\n';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_row: the payload line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'    \'payload\', jsonb_build_object(\'data\', clean, \'custom\', cclean, \'raw\', coalesce(p_row -> \'data\', \'{}\'::jsonb), \'raw_custom\', coalesce(p_row -> \'custom\', \'{}\'::jsonb)), \'region_id\', region, \'site_id\', s.id, \'site_code\', coalesce(s.site_code, scode),\n');
    EXECUTE def;
  END IF;
END $$;
