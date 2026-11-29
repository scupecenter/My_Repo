-- 1061 (DI-11, stream / site / Master batches): the same correction of a refused row in the preview as 1060, for the batches whose rows are staged from the raw file row.
-- Additive. One table (the raw file row kept next to its batch, written only by the staging), the staging functions patched in place to keep it, and one definer
-- function for the uploader. A batch staged before this keeps no raw row: its rows are corrected in the file (error report), as before.
CREATE TABLE import_batch_row_raw (
  batch_id UUID NOT NULL REFERENCES import_batches (id) ON DELETE CASCADE,
  sheet    TEXT NOT NULL,
  row_no   INTEGER NOT NULL,
  raw      JSONB NOT NULL,
  PRIMARY KEY (batch_id, sheet, row_no)
);
COMMENT ON TABLE import_batch_row_raw IS 'DI-11: the file row as it was read (cells by column code, or the data of a new-site row), kept while the batch can still be corrected. Written only by the staging functions and imp_fix_batch_row_raw.';
ALTER TABLE import_batch_row_raw ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON import_batch_row_raw FOR SELECT USING (imp_batch_visible(batch_id));
CREATE POLICY rls_definer ON import_batch_row_raw FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON import_batch_row_raw TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON import_batch_row_raw FROM pmis_app;
    GRANT SELECT ON import_batch_row_raw TO pmis_app;
  END IF;
END $$;

-- The staging functions keep the raw row. Patched in place; each patch checks its anchor and is safe to run again.
DO $$
DECLARE def text; hits int;
BEGIN
  -- (a) the stream rows read by imp_stream_eval (the part before the Master wrapper): the result carries the row it read
  def := pg_get_functiondef('public.imp_stream_eval_pre_0144(jsonb,jsonb,text,text)'::regprocedure);
  IF position('''raw'', el' IN def) = 0 THEN
    IF position('''res'', public.imp_stage_task_row(cols, el, task_site, r_view, r_import, r_edit, p_mode, hw_cutoff)));' IN def) = 0 THEN
      RAISE EXCEPTION 'imp_stream_eval_pre_0144: the anchor is missing'; END IF;
    def := replace(def, '''res'', public.imp_stage_task_row(cols, el, task_site, r_view, r_import, r_edit, p_mode, hw_cutoff)));',
                        '''res'', public.imp_stage_task_row(cols, el, task_site, r_view, r_import, r_edit, p_mode, hw_cutoff), ''raw'', el));');
    EXECUTE def;
  END IF;
  -- (b) the Master sheet: the raw row is the one the file gave, before the Master rules read it
  def := pg_get_functiondef('public.imp_stream_eval(jsonb,jsonb,text,text)'::regprocedure);
  IF position('''raw'', p_rows' IN def) = 0 THEN
    IF position('out_ := array_append(out_, el || jsonb_build_object(''mina'', cnt));' IN def) = 0 THEN RAISE EXCEPTION 'imp_stream_eval: the anchor is missing'; END IF;
    def := replace(def, 'out_ := array_append(out_, el || jsonb_build_object(''mina'', cnt));',
                        'out_ := array_append(out_, el || jsonb_build_object(''mina'', cnt, ''raw'', p_rows -> (i - 1)));');
    EXECUTE def;
  END IF;
  -- (c) the stream batch insert keeps one raw row per file row
  def := pg_get_functiondef('public.imp_insert_task_batch(uuid,text,text,text,text,uuid,text,jsonb,uuid,uuid,text)'::regprocedure);
  IF position('import_batch_row_raw' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, 'RETURN bid;', ''))) / length('RETURN bid;');
    IF hits <> 1 THEN RAISE EXCEPTION 'imp_insert_task_batch: expected one RETURN bid, found %', hits; END IF;
    def := replace(def, 'RETURN bid;', 'INSERT INTO public.import_batch_row_raw (batch_id, sheet, row_no, raw)
  SELECT DISTINCT ON (r ->> ''sheet'', (r ->> ''row_no'')::int) bid, r ->> ''sheet'', (r ->> ''row_no'')::int, r -> ''raw''
  FROM jsonb_array_elements(p_results) r WHERE r ? ''raw'' AND jsonb_typeof(r -> ''raw'') = ''object'';
  RETURN bid;');
    EXECUTE def;
  END IF;
  -- (d) the new-sites batch insert keeps the rows as they were read
  def := pg_get_functiondef('public.imp_stage_site_batch(text,integer,text,text,text,jsonb)'::regprocedure);
  IF position('import_batch_row_raw' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, 'RETURN bid;', ''))) / length('RETURN bid;');
    IF hits <> 1 THEN RAISE EXCEPTION 'imp_stage_site_batch: expected one RETURN bid, found %', hits; END IF;
    def := replace(def, 'RETURN bid;', 'INSERT INTO public.import_batch_row_raw (batch_id, sheet, row_no, raw)
  SELECT DISTINCT ON (coalesce(x ->> ''sheet'', ''Data''), (x ->> ''row_no'')::int) bid, coalesce(x ->> ''sheet'', ''Data''), (x ->> ''row_no'')::int, x
  FROM jsonb_array_elements(p_rows) x WHERE jsonb_typeof(x) = ''object'';
  RETURN bid;');
    EXECUTE def;
  END IF;
END $$;

-- The uploader (only) corrects the cells of one refused row of a batch that has not been sent. The row is read again by the SAME functions as the file
-- (imp_stream_eval for a stream or Master unit, the new-site checks for a new-sites row), with the regions the uploader holds now. Nothing is sent, decided or
-- created here, and the audit row names the cells, never the values. A historical load is corrected in the file (its locks and cutoff are the load's).
CREATE OR REPLACE FUNCTION imp_fix_batch_row_raw(p_batch uuid, p_row uuid, p_patch jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); b public.import_batches%ROWTYPE; r public.import_batch_rows%ROWTYPE; v public.template_versions%ROWTYPE; errs jsonb := '[]'::jsonb;
  k text; pdata jsonb := coalesce(p_patch -> 'data', '{}'::jsonb); rawj jsonb; raw2 jsonb; cells text[] := ARRAY[]::text[]; ctx jsonb; res jsonb; it jsonb; items jsonb;
  r_import int[]; r_view int[]; r_edit int[]; r_create int[]; task_site uuid; min_ord int; rowerrs jsonb; flat jsonb := '[]'::jsonb; f jsonb; n int := 0; cols jsonb;
  site_errs jsonb; e jsonb; region int; ckey text; clean jsonb; diffj jsonb; act text; seen_in int; n_err int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND OR NOT public.imp_batch_visible(p_batch) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The batch does not exist or is not visible to you.')); END IF;
  IF b.uploaded_by <> actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the person who uploaded the file can correct its rows.')); END IF;
  IF b.status <> 'validated' OR b.register_key IS NOT NULL OR (b.stream_code IS NULL AND b.entity IS DISTINCT FROM 'site') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Rows are corrected before the upload is sent, in a task or new-sites upload.'));
  END IF;
  IF coalesce(b.historical_load, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A historical load is corrected in the file and uploaded again.'));
  END IF;
  SELECT * INTO r FROM public.import_batch_rows WHERE id = p_row AND batch_id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The row does not exist in this batch.')); END IF;
  IF r.action <> 'error' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a refused row is corrected.')); END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR jsonb_typeof(pdata) <> 'object' THEN errs := errs || public.reg_err_item('/patch', 'invalid', 'The corrected cells are an object.'); END IF;
  IF jsonb_array_length(errs) = 0 THEN
    FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
      IF k NOT IN ('data', 'site_code') THEN errs := errs || public.reg_err_item('/patch/' || left(k, 40), 'invalid', 'Unknown part of the row.'); END IF;
    END LOOP;
    IF (SELECT count(*) FROM jsonb_object_keys(pdata)) > 60 THEN errs := errs || public.reg_err_item('/patch', 'invalid', 'At most 60 cells at once.'); END IF;
  END IF;
  IF coalesce(char_length(btrim(p_reason)), 0) < 3 THEN errs := errs || public.reg_err_item('/reason', 'required', 'A reason is required.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT w.raw INTO rawj FROM public.import_batch_row_raw w WHERE w.batch_id = p_batch AND w.sheet = r.sheet AND w.row_no = r.row_no;
  IF rawj IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This upload was staged before its rows could be corrected here: correct the file (error report) and upload it again.'));
  END IF;
  SELECT * INTO v FROM public.template_versions WHERE id = b.template_version_id;
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO cells FROM jsonb_object_keys(pdata) x;
  SELECT min(x.ord) INTO min_ord FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.sheet = r.sheet AND x.row_no = r.row_no;

  IF b.stream_code IS NOT NULL THEN
    r_import := public.wf_actor_regions('templates', 'import'); r_view := public.wf_actor_regions('sites', 'view'); r_edit := public.wf_actor_regions('sites', 'edit');
    IF (r_import IS NOT NULL AND cardinality(r_import) = 0) OR (r_view IS NOT NULL AND cardinality(r_view) = 0) OR (r_edit IS NOT NULL AND cardinality(r_edit) = 0) THEN
      PERFORM public.wf_err('template_rejected', jsonb_build_object('reason', 'import_not_allowed', 'detail', 'You may not import tasks of the Site Register.'));
    END IF;
    raw2 := rawj || jsonb_build_object('cells', coalesce(rawj -> 'cells', '{}'::jsonb) || pdata,
      'pre_errors', coalesce((SELECT jsonb_agg(pe) FROM jsonb_array_elements(coalesce(rawj -> 'pre_errors', '[]'::jsonb)) pe WHERE NOT (pdata ? (pe ->> 'field'))), '[]'::jsonb));
    IF nullif(btrim(p_patch ->> 'site_code'), '') IS NOT NULL THEN raw2 := raw2 || jsonb_build_object('site_code', btrim(p_patch ->> 'site_code')); END IF;
    ctx := jsonb_build_object('version_id', b.template_version_id, 'stream_code', b.stream_code, 'r_import', to_jsonb(r_import), 'r_view', to_jsonb(r_view), 'r_edit', to_jsonb(r_edit),
      'task_site', b.site_id, 'hw_cutoff', NULL);
    res := (public.imp_stream_eval(ctx, jsonb_build_array(raw2), b.mode, r.sheet) -> 0) -> 'res';
    rowerrs := coalesce(res -> 'row_errors', '[]'::jsonb);
    IF jsonb_array_length(rowerrs) > 0 THEN
      flat := flat || jsonb_build_array(jsonb_build_object('task_id', NULL, 'task_code', NULL, 'site_code', res ->> 'site_code', 'region_id', res -> 'region_id', 'site_id', res -> 'site_id', 'action', 'error',
        'decision', 'pending', 'errors', rowerrs, 'warnings', '[]'::jsonb, 'diff', '{}'::jsonb, 'payload', '{}'::jsonb, 'key', res ->> 'site_code'));
    END IF;
    FOR it IN SELECT x FROM jsonb_array_elements(coalesce(res -> 'items', '[]'::jsonb)) x LOOP
      IF it ->> 'action' <> 'error' AND it ->> 'task_id' IS NOT NULL AND EXISTS (SELECT 1 FROM public.import_batch_rows o WHERE o.batch_id = p_batch AND o.task_instance_id = (it ->> 'task_id')::uuid
           AND o.action <> 'error' AND NOT (o.sheet = r.sheet AND o.row_no = r.row_no)) THEN
        it := it || jsonb_build_object('action', 'error', 'diff', '{}'::jsonb, 'decision', 'pending', 'hold_reason', NULL,
          'errors', coalesce(it -> 'errors', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('column', 'Site ID', 'field', 'site_code', 'code', 'duplicate_in_file', 'message', 'Another row of this file is the same task of the same site.')));
      END IF;
      flat := flat || jsonb_build_array(it || jsonb_build_object('site_code', res ->> 'site_code', 'region_id', res -> 'region_id', 'site_id', res -> 'site_id'));
    END LOOP;
    IF jsonb_array_length(flat) = 0 THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The row has nothing to enter now. Correct the file and upload it again.')); END IF;
    DELETE FROM public.import_batch_rows WHERE batch_id = p_batch AND sheet = r.sheet AND row_no = r.row_no;
    FOR f IN SELECT x FROM jsonb_array_elements(flat) x LOOP
      INSERT INTO public.import_batch_rows (batch_id, row_no, sheet, site_code, region_id, target_entity, target_id, action, payload, diff, errors, warnings, decision, row_key, site_id,
        hold_reason, task_instance_id, task_code, ord, source_ref)
      VALUES (p_batch, r.row_no, r.sheet, f ->> 'site_code', (f ->> 'region_id')::int, 'task', (f ->> 'task_id')::uuid, f ->> 'action', coalesce(f -> 'payload', '{}'::jsonb), f -> 'diff', f -> 'errors',
        f -> 'warnings', f ->> 'decision', f ->> 'key', (f ->> 'site_id')::uuid, f ->> 'hold_reason', (f ->> 'task_id')::uuid, f ->> 'task_code', coalesce(min_ord, 0), r.sheet || '!' || r.row_no);
      n := n + 1;
    END LOOP;
  ELSE
    r_import := public.wf_actor_regions('templates', 'import'); r_create := public.wf_actor_regions('sites', 'create');
    IF (r_import IS NOT NULL AND cardinality(r_import) = 0) OR (r_create IS NOT NULL AND cardinality(r_create) = 0) THEN
      PERFORM public.wf_err('template_rejected', jsonb_build_object('reason', 'import_not_allowed', 'detail', 'You may not create sites from a file.'));
    END IF;
    cols := v.columns;
    raw2 := rawj || jsonb_build_object('data', coalesce(rawj -> 'data', '{}'::jsonb) || pdata);
    IF nullif(btrim(p_patch ->> 'site_code'), '') IS NOT NULL THEN raw2 := raw2 || jsonb_build_object('site_code', btrim(p_patch ->> 'site_code')); END IF;
    clean := coalesce(raw2 -> 'data', '{}'::jsonb) || CASE WHEN nullif(raw2 ->> 'site_code', '') IS NOT NULL THEN jsonb_build_object('site_code', raw2 ->> 'site_code') ELSE '{}'::jsonb END;
    site_errs := coalesce((SELECT jsonb_agg(pe) FROM jsonb_array_elements(coalesce(raw2 -> 'pre_errors', '[]'::jsonb)) pe WHERE NOT (pdata ? (pe ->> 'field'))), '[]'::jsonb);
    res := public.site_new_clean(clean, NULL);
    FOR e IN SELECT * FROM jsonb_array_elements(res -> 'errors') LOOP
      site_errs := site_errs || jsonb_build_array(public.imp_cell_err(cols, e ->> 'field', e ->> 'code', e ->> 'message'));
    END LOOP;
    region := (res -> 'clean' ->> 'region_id')::int; ckey := res -> 'clean' ->> 'site_code';
    IF ckey IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(site_errs) x WHERE x ->> 'field' = 'site_code') THEN
      SELECT o.row_no INTO seen_in FROM public.import_batch_rows o WHERE o.batch_id = p_batch AND o.row_key = ckey AND o.action = 'create' AND o.id <> p_row ORDER BY o.row_no LIMIT 1;
      IF seen_in IS NOT NULL THEN
        site_errs := site_errs || jsonb_build_array(public.imp_cell_err(cols, 'site_code', 'duplicate_in_file', 'Row ' || seen_in || ' of this file has the same Site ID.'));
      END IF;
    END IF;
    IF jsonb_array_length(site_errs) = 0 AND region IS NOT NULL THEN
      IF NOT public.imp_region_ok(r_import, region) THEN
        site_errs := site_errs || jsonb_build_array(jsonb_build_object('code', 'region_forbidden', 'message', 'You may not import in this region.'));
      ELSIF NOT public.imp_region_ok(r_create, region) THEN
        site_errs := site_errs || jsonb_build_array(jsonb_build_object('code', 'action_forbidden', 'message', 'You may not create sites in this region.'));
      ELSIF NOT public.site_new_holds(region, 'entry') THEN
        site_errs := site_errs || jsonb_build_array(jsonb_build_object('code', 'not_entry_holder', 'message', 'You are not a Data Entry holder (L1) of the Site creation row of the Matrix in this region.'));
      END IF;
    END IF;
    diffj := '{}'::jsonb;
    IF jsonb_array_length(site_errs) = 0 THEN
      FOR k IN SELECT jsonb_object_keys(res -> 'clean') LOOP diffj := diffj || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', res -> 'clean' -> k)); END LOOP;
    END IF;
    act := CASE WHEN jsonb_array_length(site_errs) = 0 THEN 'create' ELSE 'error' END;
    UPDATE public.import_batch_rows SET site_code = ckey, region_id = region, action = act, payload = jsonb_build_object('data', res -> 'clean'), diff = diffj, errors = site_errs,
      decision = 'pending', row_key = ckey, warnings = CASE WHEN jsonb_array_length(coalesce(res -> 'warnings', '[]'::jsonb)) > 0 THEN res -> 'warnings' END WHERE id = p_row;
    n := 1;
  END IF;
  UPDATE public.import_batch_row_raw SET raw = raw2 WHERE batch_id = p_batch AND sheet = r.sheet AND row_no = r.row_no;
  SELECT count(*) FILTER (WHERE action = 'error') INTO n_err FROM public.import_batch_rows WHERE batch_id = p_batch;
  UPDATE public.import_batches SET rows_total = (SELECT count(*) FROM public.import_batch_rows WHERE batch_id = p_batch), rows_error = n_err,
    region_scope = coalesce((SELECT array_agg(DISTINCT x.region_id) FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.action <> 'error' AND x.region_id IS NOT NULL), ARRAY[]::int[])
  WHERE id = p_batch;
  PERFORM public.log_audit_write('import_batch.row_fix', 'import_batch_row', p_row::text, NULL,
    jsonb_build_object('batch_id', p_batch, 'row_no', r.row_no, 'sheet', r.sheet, 'cells', to_jsonb(cells), 'rows_now', n,
      'errors', (SELECT count(*) FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.sheet = r.sheet AND x.row_no = r.row_no AND x.action = 'error')), btrim(p_reason));
  RETURN jsonb_build_object('id', p_row, 'row_no', r.row_no,
    'action', CASE WHEN EXISTS (SELECT 1 FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.sheet = r.sheet AND x.row_no = r.row_no AND x.action = 'error') THEN 'error'
                   ELSE coalesce((SELECT x.action FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.sheet = r.sheet AND x.row_no = r.row_no ORDER BY x.ord, x.id LIMIT 1), 'error') END,
    'errors', coalesce((SELECT jsonb_agg(er) FROM public.import_batch_rows x, jsonb_array_elements(coalesce(x.errors, '[]'::jsonb)) er
                         WHERE x.batch_id = p_batch AND x.sheet = r.sheet AND x.row_no = r.row_no AND x.action = 'error'), '[]'::jsonb));
END $$;

DO $$
BEGIN
  ALTER FUNCTION imp_fix_batch_row_raw(uuid,uuid,jsonb,text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION imp_fix_batch_row_raw(uuid,uuid,jsonb,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION imp_fix_batch_row_raw(uuid,uuid,jsonb,text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION imp_fix_batch_row_raw(uuid,uuid,jsonb,text) TO pmis_app; END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''import_batch_row_raw''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''import_batch_row_raw''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.import_batch_row_raw TO pmis_reset_owner;
