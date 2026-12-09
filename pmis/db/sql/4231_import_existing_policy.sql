-- 4231 DAY1-8: what an upload does with a row that matches an EXISTING record: "update" (default, as before), "skip" or "create".
-- Additive: one setting, three new functions; imp_stage_register_row and imp_batch_counts replaced (no table, column, permission or stored row changes).
--
-- WHAT. The setting `imports.existing_rows` = {"default": "update", "registers": {}} chooses, for all registers or per register, what a row that matches an
-- existing record does. "update" (default): the record is updated, the preview shows the per-field old -> new diff, nothing changes from today.
-- "skip": the row is set aside as a refused row with the code `duplicate_skipped`; its cells and its diff stay in the batch review, it is never approved, saved or exported.
-- "create": a NEW record is created; the last value of the matched unique key is suffixed with " (2)" so the key stays unique, and the diff is rebuilt as a creation.
-- PER-ROW OVERRIDE. imp_set_row_action(batch, row, action, reason) lets an importer override one staged row of the preview (update <-> skip <-> create), with reason and audit
-- ('imp_row_action'); the override state and the values needed to restore it ride in the row payload (`_policy`), so an override is never lost and always reversible.
-- Applies to every register import through the shared upload path (imp_stage_register_row, used by the sync and the async upload); master, sites, stream, list-values and
-- holiday templates are unchanged. The batch counts gain c_skipped.
-- SETTING DOOR. Changes only through admin_set_imp_existing_policy (reason, version, audit), like imports.duplicate_rows (0432). The mode of one register is imp_existing_mode(register_key).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.existing_rows', '{"default": "update", "registers": {}}'::jsonb,
        '4231: a row that matches an existing record: "update" (default, the record is updated), "skip" (the row is set aside and listed) or "create" (a new record, its unique key suffixed). Default for all, and per register.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION imp_existing_mode(p_register text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; m text;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job, a named job such as import_batch_resume) for the background staging.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'imp_existing_mode: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'imports.existing_rows';
  m := coalesce(v -> 'registers' ->> p_register, v ->> 'default', 'update');
  RETURN CASE WHEN m IN ('skip', 'create') THEN m ELSE 'update' END;
END $$;

CREATE OR REPLACE FUNCTION imp_existing_policy_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; d text; regs jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.existing_rows';
  d := CASE WHEN s.value ->> 'default' IN ('skip', 'create') THEN s.value ->> 'default' ELSE 'update' END;
  SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) INTO regs
    FROM (SELECT e.key AS k, CASE WHEN e.value #>> '{}' IN ('skip', 'create') THEN e.value #>> '{}' ELSE 'update' END AS v
            FROM jsonb_each(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) e
            JOIN public.register_definitions rd ON rd.register_key = e.key) q;
  RETURN jsonb_build_object('default', d, 'registers', regs, 'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('imports.existing_rows'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imp_existing_policy(p_default text, p_registers jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; e record; regs jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_default IS NULL OR p_default NOT IN ('skip', 'update', 'create') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default', 'invalid', 'skip, update or create.')));
  END IF;
  IF p_registers IS NULL OR jsonb_typeof(p_registers) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers', 'invalid', 'An object of register key to skip, update or create.')));
  END IF;
  FOR e IN SELECT key, value FROM jsonb_each(p_registers) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = e.key) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers/' || e.key, 'unknown_register', 'This register does not exist.')));
    END IF;
    IF jsonb_typeof(e.value) <> 'string' OR (e.value #>> '{}') NOT IN ('skip', 'update', 'create') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers/' || e.key, 'invalid', 'skip, update or create.')));
    END IF;
    regs := regs || jsonb_build_object(e.key, e.value);
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.existing_rows', '{"default": "update", "registers": {}}'::jsonb, '4231: a row that matches an existing record.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.existing_rows' FOR UPDATE;
  cur := public.imp_existing_policy_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur ->> 'default' = p_default AND cur -> 'registers' = regs THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('default', p_default, 'registers', regs), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.existing_rows';
  res := public.imp_existing_policy_json();
  PERFORM public.log_audit_write('imp_existing_policy_update', 'setting', 'imports.existing_rows',
    jsonb_build_object('default', cur -> 'default', 'registers', cur -> 'registers'), jsonb_build_object('default', p_default, 'registers', regs), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_exist_rows ON settings;
DROP TRIGGER IF EXISTS b_settings_exist_rows_update ON settings;
DROP TRIGGER IF EXISTS b_settings_exist_rows_delete ON settings;
CREATE TRIGGER b_settings_exist_rows BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.existing_rows') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_exist_rows_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.existing_rows' OR NEW.key = 'imports.existing_rows') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_exist_rows_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.existing_rows') EXECUTE FUNCTION settings_guarded_keys();

-- The row staging gains the existing-record policy hook (the 0125 body, with the policy applied before the result is returned).
CREATE OR REPLACE FUNCTION public.imp_stage_register_row(p_key text, p_keysets jsonb, p_cols jsonb, p_row jsonb, p_task_site uuid, p_entity text, p_view integer[], p_imp integer[], p_create integer[], p_edit integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); d public.register_definitions%ROWTYPE; s public.sites%ROWTYPE;
  errs jsonb := coalesce(p_row -> 'pre_errors', '[]'::jsonb); data jsonb := coalesce(p_row -> 'data', '{}'::jsonb); custom jsonb := coalesce(p_row -> 'custom', '{}'::jsonb);
  clean jsonb := '{}'::jsonb; cclean jsonb := '{}'::jsonb; scode text := nullif(btrim(p_row ->> 'site_code'), ''); rtype text := nullif(btrim(p_row ->> 'record_type'), '');
  rid text := nullif(btrim(p_row ->> 'record_id'), ''); no_site boolean; ent uuid; ents uuid[]; n int; col record; k text; v jsonb; tid uuid; msg text; j jsonb; e jsonb;
  cur public.register_records%ROWTYPE; opn public.register_records%ROWTYPE; base_data jsonb := '{}'::jsonb; base_custom jsonb := '{}'::jsonb; diff jsonb := '{}'::jsonb;
  action text; decision text := 'pending'; hold text; base_id uuid; region int; rkey text; sig text; ks jsonb; usable boolean; kc text; fd public.field_definitions%ROWTYPE;
  merged jsonb; mcustom jsonb; probe uuid; perrs jsonb := '[]'::jsonb; perr text; item jsonb; glob boolean; keyparts text[] := ARRAY[]::text[]; used_set jsonb;
  has_entry boolean; emode text; kf text;
BEGIN
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_key;

  -- record type
  IF rtype IS NOT NULL THEN
    SELECT x INTO rtype FROM unnest(d.record_types) x WHERE lower(x) = lower(rtype) LIMIT 1;
    IF rtype IS NULL THEN
      errs := errs || public.imp_cell_err(p_cols, 'record_type', 'not_in_list', 'Not a record type of this register.');
      rtype := '?';
    END IF;
  END IF;
  no_site := NOT d.site_scoped OR coalesce(rtype = ANY (d.site_optional_types), false);

  -- site, inside the caller's regions (unknown and out-of-scope sites answer the same)
  IF NOT no_site THEN
    IF scode IS NULL THEN
      errs := errs || public.imp_cell_err(p_cols, 'site_code', 'required', 'The Site ID is required.');
    ELSE
      SELECT * INTO s FROM public.sites x WHERE upper(x.site_code) = upper(scode) AND public.app_region_check(x.region_id) AND public.imp_region_ok(p_view, x.region_id);
      IF NOT FOUND THEN
        errs := errs || public.imp_cell_err(p_cols, 'site_code', 'site_not_in_scope', 'Unknown site, or a site outside your regions.');
      ELSIF p_task_site IS NOT NULL AND s.id <> p_task_site THEN
        errs := errs || public.imp_cell_err(p_cols, 'site_code', 'not_task_site', 'This file was uploaded from a task: only the rows of the task''s site are accepted.');
      END IF;
    END IF;
  ELSIF scode IS NOT NULL THEN
    errs := errs || public.imp_cell_err(p_cols, 'site_code', 'not_site_scoped', 'This record has no site: leave Site ID empty.');
  END IF;
  region := s.region_id;
  glob := no_site;

  -- the values: names and employee IDs become ids, then the same cleaning as manual entry
  FOR col IN SELECT c ->> 'code' AS code, c ->> 'type' AS type, c ->> 'kind' AS kind, coalesce((c ->> 'derived')::boolean, false) AS derived
             FROM jsonb_array_elements(p_cols) c WHERE c ->> 'kind' = 'field' LOOP
    IF col.derived THEN data := data - col.code; CONTINUE; END IF;
    IF NOT (data ? col.code) THEN CONTINUE; END IF;
    v := data -> col.code;
    IF col.type = 'external_team' THEN
      SELECT count(*), min(t.id::text) INTO n, msg FROM public.external_teams t WHERE lower(t.name) = lower(btrim(v #>> '{}')) AND t.is_active;
      IF n = 1 THEN data := data || jsonb_build_object(col.code, msg);
      ELSE errs := errs || public.imp_cell_err(p_cols, col.code, CASE WHEN n = 0 THEN 'unknown_team' ELSE 'ambiguous_team' END, CASE WHEN n = 0 THEN 'Unknown or inactive team.' ELSE 'More than one team has this name.' END);
           data := data - col.code; END IF;
    ELSIF col.type = 'user' THEN
      SELECT count(*), min(u.id::text) INTO n, msg FROM public.users u WHERE u.deleted_at IS NULL AND (btrim(u.employee_id) = btrim(v #>> '{}') OR lower(u.email) = lower(btrim(v #>> '{}')));
      IF n = 1 THEN data := data || jsonb_build_object(col.code, msg);
      ELSE errs := errs || public.imp_cell_err(p_cols, col.code, 'unknown_user', 'Type the 4-digit employee ID or the e-mail of an existing user.');
           data := data - col.code; END IF;
    END IF;
  END LOOP;
  BEGIN
    clean := public.reg_clean_data(p_key, data);
  EXCEPTION WHEN others THEN
    j := public.imp_wf_json(SQLERRM);
    IF j ->> 'code' = 'validation_failed' THEN
      FOR e IN SELECT * FROM jsonb_array_elements(j -> 'extra' -> 'errors') LOOP
        errs := errs || public.imp_cell_err(p_cols, regexp_replace(e ->> 'path', '^/data/', ''), e ->> 'code', e ->> 'message');
      END LOOP;
    ELSE
      errs := errs || jsonb_build_array(jsonb_build_object('code', 'row_failed', 'message', 'The row could not be read.'));
    END IF;
  END;
  -- Excel type mistakes arrive as text: the cleaning reports them. Blank cells never clear a value (they are not sent).
  clean := jsonb_strip_nulls(clean);

  -- custom fields (the admin-added columns)
  FOR k, v IN SELECT * FROM jsonb_each(custom) LOOP
    SELECT * INTO fd FROM public.field_definitions x WHERE x.entity_type::text = p_entity AND x.code = k AND x.is_active AND x.in_templates AND x.task_code IS NULL;
    IF NOT FOUND THEN CONTINUE; END IF;
    msg := public.custom_check_value(fd, v);
    IF msg IS NOT NULL THEN errs := errs || public.imp_cell_err(p_cols, k, 'invalid', initcap(msg) || '.');
    ELSE cclean := cclean || jsonb_build_object(k, v); END IF;
  END LOOP;

  -- match: Record ID first, then the natural keys
  IF rid IS NOT NULL THEN
    BEGIN
      SELECT x.entity_id INTO ent FROM public.register_records x
      WHERE x.entity_id = rid::uuid AND x.register_key = p_key AND x.state <> 'voided' AND public.app_region_read(x.is_global, x.region_id) LIMIT 1;
    EXCEPTION WHEN others THEN ent := NULL;
    END;
    IF ent IS NULL THEN errs := errs || public.imp_cell_err(p_cols, 'record_id', 'record_not_found', 'No record of this register has this Record ID, or it is outside your regions.'); END IF;
  END IF;
  IF ent IS NULL AND rid IS NULL AND jsonb_array_length(errs) = 0 THEN
    FOR ks IN SELECT * FROM jsonb_array_elements(p_keysets) LOOP
      usable := true;
      FOR kc IN SELECT * FROM jsonb_array_elements_text(ks) LOOP
        IF kc = 'site_code' THEN usable := usable AND s.id IS NOT NULL;
        ELSIF kc = 'record_type' THEN usable := usable AND rtype IS NOT NULL;
        ELSE usable := usable AND clean ->> kc IS NOT NULL; END IF;
      END LOOP;
      CONTINUE WHEN NOT usable;
      used_set := ks;
      SELECT array_agg(DISTINCT x.entity_id) INTO ents FROM public.register_records x
      WHERE x.register_key = p_key AND x.state <> 'voided' AND public.app_region_read(x.is_global, x.region_id)
        AND x.version_no = (SELECT max(y.version_no) FROM public.register_records y WHERE y.entity_id = x.entity_id AND y.state <> 'voided')
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(ks) k2(code) WHERE
              CASE k2.code WHEN 'site_code' THEN x.site_id IS DISTINCT FROM s.id
                           WHEN 'record_type' THEN x.record_type IS DISTINCT FROM rtype
                           ELSE lower(coalesce(x.data ->> k2.code, '')) <> lower(coalesce(clean ->> k2.code, '')) END);
      IF ents IS NOT NULL AND cardinality(ents) > 1 THEN
        errs := errs || jsonb_build_array(jsonb_build_object('code', 'ambiguous_match', 'message', 'More than one record has these key values: use the Record ID.'));
      ELSIF ents IS NOT NULL THEN ent := ents[1]; END IF;
      EXIT;
    END LOOP;
  END IF;
  -- the human key
  IF used_set IS NOT NULL THEN
    FOR kc IN SELECT * FROM jsonb_array_elements_text(used_set) LOOP
      keyparts := keyparts || CASE kc WHEN 'site_code' THEN s.site_code WHEN 'record_type' THEN upper(rtype) ELSE clean ->> kc END;
    END LOOP;
  ELSE
    keyparts := ARRAY[coalesce(s.site_code, scode), CASE WHEN rtype IS NOT NULL AND rtype <> '?' THEN upper(rtype) END];
  END IF;
  rkey := nullif(array_to_string(array_remove(keyparts, NULL), ' / '), '');
  sig := CASE WHEN ent IS NOT NULL THEN 'e:' || ent::text WHEN used_set IS NOT NULL THEN 'k:' || md5(array_to_string(keyparts, '|')) END;

  -- the version to compare with
  IF ent IS NOT NULL THEN
    SELECT * INTO cur FROM public.register_records x WHERE x.entity_id = ent AND x.state = 'approved' AND x.is_current;
    SELECT * INTO opn FROM public.register_records x WHERE x.entity_id = ent AND x.state IN ('entry', 'in_review', 'in_approval');
    IF cur.id IS NOT NULL THEN base_data := cur.data; base_custom := cur.custom; base_id := cur.id;
    ELSIF opn.id IS NOT NULL THEN base_data := opn.data; base_custom := opn.custom; base_id := opn.id; END IF;
    IF opn.id IS NOT NULL THEN decision := 'pending_previous_approval'; hold := 'open_version'; END IF;
    IF jsonb_array_length(errs) = 0 AND coalesce(s.id, cur.site_id, opn.site_id) IS NOT NULL AND s.id IS NOT NULL
       AND coalesce(cur.site_id, opn.site_id) IS DISTINCT FROM s.id THEN
      errs := errs || public.imp_cell_err(p_cols, 'site_code', 'site_mismatch', 'The Record ID belongs to another site.');
    END IF;
    IF jsonb_array_length(errs) = 0 AND rtype IS NOT NULL AND coalesce(cur.record_type, opn.record_type) IS DISTINCT FROM rtype THEN
      errs := errs || public.imp_cell_err(p_cols, 'record_type', 'type_mismatch', 'The Record ID belongs to a record of another type.');
    END IF;
    IF jsonb_array_length(errs) = 0 AND s.id IS NULL AND coalesce(cur.site_id, opn.site_id) IS NOT NULL THEN
      SELECT * INTO s FROM public.sites x WHERE x.id = coalesce(cur.site_id, opn.site_id);
      region := s.region_id;
    END IF;
  END IF;

  -- the diff
  IF jsonb_array_length(errs) = 0 THEN
    FOR k, v IN SELECT * FROM jsonb_each(clean) LOOP
      IF ent IS NULL THEN diff := diff || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', v));
      ELSIF base_data -> k IS DISTINCT FROM v THEN diff := diff || jsonb_build_object(k, jsonb_build_object('old', base_data -> k, 'new', v)); END IF;
    END LOOP;
    FOR k, v IN SELECT * FROM jsonb_each(cclean) LOOP
      IF ent IS NULL THEN diff := diff || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', v));
      ELSIF base_custom -> k IS DISTINCT FROM v THEN diff := diff || jsonb_build_object(k, jsonb_build_object('old', base_custom -> k, 'new', v)); END IF;
    END LOOP;
    action := CASE WHEN ent IS NULL THEN 'create' WHEN diff = '{}'::jsonb THEN 'unchanged' ELSE 'update' END;
    IF action = 'unchanged' THEN decision := 'pending'; hold := NULL; END IF;
    IF action = 'create' AND NOT no_site AND s.id IS NULL THEN action := 'error'; END IF;
  END IF;

  -- the caller's rights on this row: import, create or edit, and the entry level of the register row
  IF jsonb_array_length(errs) = 0 AND action IN ('create', 'update') THEN
    IF NOT public.imp_region_ok(p_imp, region) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('code', 'region_forbidden', 'message', 'You may not import in this region.'));
    ELSIF NOT public.imp_region_ok(CASE action WHEN 'create' THEN p_create ELSE p_edit END, region) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('code', 'action_forbidden', 'message', 'You may not ' || CASE action WHEN 'create' THEN 'create' ELSE 'edit' END || ' records of this register in this region.'));
    ELSE
      has_entry := EXISTS (SELECT 1 FROM public.reg_entry_holders(p_key, region) h WHERE h.user_id = actor)
                   OR (public.app_user_is_system_admin(actor) AND NOT EXISTS (SELECT 1 FROM public.reg_entry_holders(p_key, region)))
                   OR public.hrf_staging();   -- 0125: the historical direct approval (the row is noted and audited after the staging, hrf_note_batches)
      IF NOT has_entry THEN
        errs := errs || jsonb_build_array(jsonb_build_object('code', 'not_entry_holder', 'message', 'You are not an entry holder (L1) of the ' || d.name_en || ' row of the Matrix.'));
      END IF;
    END IF;
  END IF;

  -- the register's own rules (reg_validate) on a probe record that is rolled back at once
  IF jsonb_array_length(errs) = 0 AND action IN ('create', 'update') THEN
    merged := jsonb_strip_nulls(base_data || clean);
    mcustom := jsonb_strip_nulls(base_custom || cclean);
    BEGIN
      INSERT INTO public.register_records (entity_id, version_no, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, created_by)
      VALUES (gen_random_uuid(), 2, p_key, nullif(rtype, '?'), s.id, region, glob AND s.id IS NULL, 2, merged, mcustom, actor) RETURNING id INTO probe;
      perrs := public.reg_validate(probe);
      RAISE EXCEPTION 'imp:probe_done';
    EXCEPTION WHEN others THEN
      IF SQLERRM <> 'imp:probe_done' THEN
        j := public.imp_wf_json(SQLERRM);
        IF j IS NOT NULL THEN perr := coalesce(j -> 'extra' ->> 'detail', 'The row is not valid.'); ELSE perr := SQLERRM; END IF;
        perrs := jsonb_build_array(jsonb_build_object('path', '/row', 'code', 'invalid', 'message', left(perr, 300)));
      END IF;
    END;
    FOR item IN SELECT * FROM jsonb_array_elements(perrs) LOOP
      errs := errs || public.imp_cell_err(p_cols, CASE WHEN item ->> 'path' LIKE '/data/%' THEN regexp_replace(item ->> 'path', '^/data/', '') WHEN item ->> 'path' = '/site_id' THEN 'site_code' ELSE 'record_id' END,
                                          item ->> 'code', item ->> 'message');
    END LOOP;
  END IF;

  IF jsonb_array_length(errs) > 0 THEN action := 'error'; diff := '{}'::jsonb; decision := 'pending'; hold := NULL; END IF;
  -- 4231: the import policy for a row that matches an existing record (the staged default of imp_existing_mode)
  IF jsonb_array_length(errs) = 0 AND ent IS NOT NULL AND action = 'update' THEN
    emode := public.imp_existing_mode(p_key);
    IF emode = 'skip' THEN
      -- skipped, but visible: the row stays in the batch as an error row with its diff
      action := 'error';
      errs := jsonb_build_array(jsonb_build_object('code', 'duplicate_skipped', 'message', 'This row matches an existing record and the import policy skips duplicates.'));
      decision := 'pending'; hold := NULL;
    ELSIF emode = 'create' THEN
      -- a new record, its unique key suffixed with (2): the diff is rebuilt as a creation
      SELECT t.x INTO kf FROM jsonb_array_elements_text(used_set) WITH ORDINALITY AS t(x, n) WHERE t.x NOT IN ('site_code', 'record_type') ORDER BY t.n DESC LIMIT 1;
      IF kf IS NOT NULL AND clean ? kf THEN clean := jsonb_set(clean, ARRAY[kf], to_jsonb(coalesce(clean ->> kf, '') || ' (2)')); END IF;
      rkey := coalesce(rkey, '') || ' (2)';
      sig := NULL; ent := NULL; base_id := NULL; decision := 'pending'; hold := NULL;
      diff := '{}'::jsonb;
      FOR k, v IN SELECT * FROM jsonb_each(clean) LOOP diff := diff || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', v)); END LOOP;
      FOR k, v IN SELECT * FROM jsonb_each(cclean) LOOP diff := diff || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', v)); END LOOP;
      action := 'create';
    END IF;
  END IF;
  RETURN jsonb_build_object('action', action, 'decision', decision, 'hold_reason', hold, 'errors', errs, 'diff', diff,
    'payload', jsonb_build_object('data', clean, 'custom', cclean), 'region_id', region, 'site_id', s.id, 'site_code', coalesce(s.site_code, scode),
    'record_type', nullif(rtype, '?'), 'key', rkey, 'matched_entity_id', ent, 'base_record_id', base_id, 'sig', sig);
END $function$;

-- The 0642 link validation (contract 0.15.571) survives this rebuild: the two patches of 0642 are applied again to the text above (anchored, asserted, idempotent: nothing happens when the function already calls imp_link_errors).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure);
  IF position('imp_link_errors' IN def) = 0 THEN
    -- (a) the link check, after the values are cleaned
    n := E'  clean := jsonb_strip_nulls(clean);\n';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_row: the clean line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n || E'  FOR item IN SELECT * FROM jsonb_array_elements(public.imp_link_errors(p_key, clean)) LOOP\n'
      || E'    errs := errs || public.imp_cell_err(p_cols, regexp_replace(item ->> ''path'', ''^/data/'', ''''), item ->> ''code'', item ->> ''message'');\n'
      || E'    clean := clean - regexp_replace(item ->> ''path'', ''^/data/'', '''');\n  END LOOP;\n');
    -- (b) the errors of the rules of the register on the probe record keep their column and their message
    n := E'perrs := jsonb_build_array(jsonb_build_object(''path'', ''/row'', ''code'', ''invalid'', ''message'', left(perr, 300)));';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_row: the probe error line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'perrs := CASE WHEN j ->> ''code'' = ''validation_failed'' AND jsonb_typeof(j -> ''extra'' -> ''errors'') = ''array'' AND jsonb_array_length(j -> ''extra'' -> ''errors'') > 0\n'
      || E'                       THEN j -> ''extra'' -> ''errors''\n'
      || E'                       ELSE jsonb_build_array(jsonb_build_object(''path'', ''/row'', ''code'', ''invalid'', ''message'', left(perr, 300))) END;');
    EXECUTE def;
  END IF;
END $$;

-- The per-row override of the upload preview: a staged row that matches an existing record can be switched between update, skip and create,
-- with reason and audit; the state needed to restore rides in the row payload (_policy), so an override is never lost and always reversible.
CREATE OR REPLACE FUNCTION imp_set_row_action(p_batch uuid, p_row uuid, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.import_batch_rows%ROWTYPE; b public.import_batches%ROWTYPE; rimp integer[];
  pol jsonb; oact text; kf text; ndata jsonb; ncustom jsonb; ndiff jsonb := '{}'::jsonb; k text; v jsonb;
  rec public.register_records%ROWTYPE; mk jsonb;
  rd public.register_definitions%ROWTYPE; has_entry boolean; actor uuid := public.app_actor();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('skip', 'update', 'create') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action', 'invalid', 'skip, update or create.')));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.imp_batch_visible(p_batch) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The batch does not exist or is not visible to you.')); END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch;
  SELECT * INTO r FROM public.import_batch_rows WHERE id = p_row AND batch_id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The row does not exist in this batch.')); END IF;
  rimp := public.wf_actor_regions('templates', 'import');
  IF NOT public.imp_region_ok(rimp, r.region_id) THEN PERFORM public.wf_err('region_forbidden'); END IF;
  IF b.status NOT IN ('validated', 'in_approval', 'partially_approved') THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The batch is already finished.')); END IF;
  IF r.decision <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The row is already decided.')); END IF;
  pol := r.payload -> '_policy';
  oact := CASE WHEN r.action = 'update' AND r.matched_entity_id IS NOT NULL THEN 'update'
               WHEN r.action = 'error' AND coalesce(r.errors, '[]'::jsonb) @> '[{"code": "duplicate_skipped"}]'::jsonb THEN 'skip'
               WHEN r.action = 'create' AND pol ->> 'override' = 'create' THEN 'create' END;
  IF oact IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a row that matches an existing record can be changed.')); END IF;
  IF oact = p_action THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The row already has this action.')); END IF;

  -- restore the matched update first when the row is a skipped or a created duplicate
  IF oact IN ('skip', 'create') AND p_action IN ('update', 'create') THEN
    ndata := coalesce(r.payload -> 'data', '{}'::jsonb); ncustom := coalesce(r.payload -> 'custom', '{}'::jsonb);
    IF oact = 'create' THEN
      kf := pol ->> 'key_field';
      IF kf IS NOT NULL AND ndata ? kf AND (ndata ->> kf) LIKE '% (2)' THEN ndata := jsonb_set(ndata, ARRAY[kf], to_jsonb(left(ndata ->> kf, -4))); END IF;
      r.row_key := pol ->> 'original_key';
      r.matched_entity_id := nullif(pol ->> 'matched_entity_id', '')::uuid;
      r.base_record_id := nullif(pol ->> 'base_record_id', '')::uuid;
    END IF;
    -- rebuild the diff against the matched record (the approved current, else the open version)
    SELECT * INTO rec FROM public.register_records x WHERE x.entity_id = r.matched_entity_id AND x.state = 'approved' AND x.is_current;
    IF rec.id IS NULL THEN SELECT * INTO rec FROM public.register_records x WHERE x.id = r.base_record_id; END IF;
    ndiff := '{}'::jsonb;
    FOR k, v IN SELECT * FROM jsonb_each(ndata) LOOP
      IF rec.id IS NULL OR coalesce(rec.data, '{}'::jsonb) -> k IS DISTINCT FROM v THEN ndiff := ndiff || jsonb_build_object(k, jsonb_build_object('old', CASE WHEN rec.id IS NULL THEN NULL ELSE coalesce(rec.data, '{}'::jsonb) -> k END, 'new', v)); END IF;
    END LOOP;
    FOR k, v IN SELECT * FROM jsonb_each(ncustom) LOOP
      IF rec.id IS NULL OR coalesce(rec.custom, '{}'::jsonb) -> k IS DISTINCT FROM v THEN ndiff := ndiff || jsonb_build_object(k, jsonb_build_object('old', CASE WHEN rec.id IS NULL THEN NULL ELSE coalesce(rec.custom, '{}'::jsonb) -> k END, 'new', v)); END IF;
    END LOOP;
    r.payload := (jsonb_build_object('data', ndata, 'custom', ncustom) || coalesce((r.payload - 'data' - 'custom' - '_policy'), '{}'::jsonb));
    r.diff := ndiff; r.errors := '[]'::jsonb; r.action := 'update'; r.decision := 'pending'; r.hold_reason := NULL;
  END IF;

  IF p_action = 'skip' THEN
    UPDATE public.import_batch_rows SET action = 'error',
      errors = jsonb_build_array(jsonb_build_object('code', 'duplicate_skipped', 'message', 'This row matches an existing record and is skipped.')),
      payload = r.payload || jsonb_build_object('_policy', jsonb_build_object('override', 'skip', 'by', public.app_actor(), 'at', now(), 'reason', btrim(p_reason))),
      decision = 'pending', hold_reason = NULL
    WHERE id = r.id;
  ELSIF p_action = 'create' THEN
    -- the same rights as the staging of a create row (imp_stage_register_row): the create right of the register in the region of the row, and the entry level
    SELECT * INTO rd FROM public.register_definitions WHERE register_key = r.target_entity;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The register of this row does not exist.')); END IF;
    IF NOT public.imp_region_ok(public.wf_actor_regions(rd.module_key, 'create'), r.region_id) THEN PERFORM public.wf_err('region_forbidden'); END IF;
    has_entry := EXISTS (SELECT 1 FROM public.reg_entry_holders(rd.register_key, r.region_id) h WHERE h.user_id = actor)
                 OR (public.app_user_is_system_admin(actor) AND NOT EXISTS (SELECT 1 FROM public.reg_entry_holders(rd.register_key, r.region_id)));
    IF NOT has_entry THEN PERFORM public.wf_err('region_forbidden', jsonb_build_object('detail', 'You are not an entry holder (L1) of the ' || rd.name_en || ' row of the Matrix.')); END IF;
    SELECT td.match_keys INTO mk FROM public.template_definitions td WHERE td.register_key = r.target_entity AND td.kind = 'register' AND td.is_active LIMIT 1;
    SELECT t.x INTO kf FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(mk -> 0) = 'array' THEN mk -> 0 ELSE '[]'::jsonb END) WITH ORDINALITY AS t(x, n)
      WHERE t.x NOT IN ('site_code', 'record_type') AND (r.payload -> 'data') ? t.x ORDER BY t.n DESC LIMIT 1;
    ndata := coalesce(r.payload -> 'data', '{}'::jsonb); ncustom := coalesce(r.payload -> 'custom', '{}'::jsonb);
    IF kf IS NOT NULL THEN ndata := jsonb_set(ndata, ARRAY[kf], to_jsonb(coalesce(ndata ->> kf, '') || ' (2)')); END IF;
    ndiff := '{}'::jsonb;
    FOR k, v IN SELECT * FROM jsonb_each(ndata) LOOP ndiff := ndiff || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', v)); END LOOP;
    FOR k, v IN SELECT * FROM jsonb_each(ncustom) LOOP ndiff := ndiff || jsonb_build_object(k, jsonb_build_object('old', NULL, 'new', v)); END LOOP;
    UPDATE public.import_batch_rows SET action = 'create', errors = '[]'::jsonb, diff = ndiff,
      row_key = coalesce(r.row_key, '') || ' (2)',
      payload = (jsonb_build_object('data', ndata, 'custom', ncustom) || coalesce((r.payload - 'data' - 'custom' - '_policy'), '{}'::jsonb))
        || jsonb_build_object('_policy', jsonb_build_object('override', 'create', 'key_field', kf, 'original_key', r.row_key,
              'matched_entity_id', r.matched_entity_id, 'base_record_id', r.base_record_id, 'by', public.app_actor(), 'at', now(), 'reason', btrim(p_reason))),
      matched_entity_id = NULL, base_record_id = NULL, decision = 'pending', hold_reason = NULL
    WHERE id = r.id;
  ELSE  -- update
    UPDATE public.import_batch_rows SET action = 'update', errors = '[]'::jsonb, diff = r.diff, payload = r.payload - '_policy',
      row_key = r.row_key, matched_entity_id = r.matched_entity_id, base_record_id = r.base_record_id, decision = 'pending', hold_reason = NULL
    WHERE id = r.id;
  END IF;
  PERFORM public.log_audit_write('imp_row_action', 'import_batch_row', r.id::text,
    jsonb_build_object('batch_id', p_batch, 'row_no', r.row_no, 'from', oact, 'to', p_action), NULL, btrim(p_reason));
  RETURN public.imp_batch_counts(p_batch);
END $$;

-- The counts of a batch gain c_skipped (the rows set aside by the existing-record policy or by a per-row override).
CREATE OR REPLACE FUNCTION imp_batch_counts(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.import_batches%ROWTYPE; c record; st text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.imp_batch_visible(p_batch) THEN RETURN NULL; END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch;
  IF NOT FOUND THEN RETURN NULL; END IF;
  WITH x AS (
    SELECT r.action, (r.action = 'error' AND coalesce(r.errors, '[]'::jsonb) @> '[{"code": "duplicate_in_file"}]'::jsonb) AS dup, (r.action = 'error' AND coalesce(r.errors, '[]'::jsonb) @> '[{"code": "overridden_by_later_row"}]'::jsonb) AS ovr,
      (r.action = 'error' AND coalesce(r.errors, '[]'::jsonb) @> '[{"code": "duplicate_skipped"}]'::jsonb) AS skp, r.admin_approved, r.incomplete, (r.region_id IS NULL OR public.app_region_check(r.region_id)) AS vis,
      CASE WHEN r.action IN ('error', 'unchanged') THEN r.decision
           WHEN r.task_instance_id IS NOT NULL THEN
             CASE WHEN r.decision = 'pending' AND r.task_submitted_at IS NOT NULL AND ti.state = 'approved' THEN 'approved'
                  WHEN r.decision = 'pending' AND r.task_submitted_at IS NOT NULL AND ti.state IN ('open', 'entry', 'na', 'skipped') THEN 'rejected'
                  ELSE r.decision END
           WHEN r.decision = 'pending' AND rr.state = 'approved' THEN 'approved'
           WHEN r.decision = 'pending' AND rr.state = 'voided' THEN 'rejected'
           WHEN r.decision = 'pending' AND rr.state = 'entry' AND rr.submitted_at IS NOT NULL THEN 'rejected'
           ELSE r.decision END AS eff
    FROM public.import_batch_rows r
    LEFT JOIN public.register_records rr ON rr.id = r.register_record_id
    LEFT JOIN public.task_instances ti ON ti.id = r.task_instance_id
    WHERE r.batch_id = p_batch)
  SELECT count(*) FILTER (WHERE vis AND action = 'create') AS c_create, count(*) FILTER (WHERE vis AND action = 'update') AS c_update,
         count(*) FILTER (WHERE vis AND action = 'unchanged') AS c_unchanged, count(*) FILTER (WHERE vis AND action = 'error') AS c_error,
         count(*) FILTER (WHERE vis AND action IN ('create', 'update') AND eff = 'pending') AS c_pending,
         count(*) FILTER (WHERE vis AND action IN ('create', 'update') AND eff = 'approved') AS c_approved,
         count(*) FILTER (WHERE vis AND action IN ('create', 'update') AND eff = 'rejected') AS c_rejected,
         count(*) FILTER (WHERE vis AND action IN ('create', 'update') AND eff = 'pending_previous_approval') AS c_held,
         count(*) FILTER (WHERE vis AND action IN ('create', 'update') AND eff = 'saved') AS c_saved,
         count(*) FILTER (WHERE vis AND dup) AS c_duplicate, count(*) FILTER (WHERE vis AND ovr) AS c_overridden, count(*) FILTER (WHERE vis AND skp) AS c_skipped,
         count(*) FILTER (WHERE vis AND admin_approved) AS c_admin_approved, count(*) FILTER (WHERE vis AND admin_approved AND incomplete) AS c_incomplete,
         count(*) FILTER (WHERE action IN ('create', 'update') AND eff IN ('pending', 'pending_previous_approval')) AS s_open,
         count(*) FILTER (WHERE action IN ('create', 'update') AND eff = 'approved') AS s_ok,
         count(*) FILTER (WHERE action IN ('create', 'update') AND eff = 'rejected') AS s_rej
    INTO c FROM x;
  IF EXISTS (SELECT 1 FROM public.import_batch_jobs j WHERE j.batch_id = p_batch AND j.state = 'running') THEN st := 'processing';
  ELSIF b.status NOT IN ('in_approval', 'partially_approved', 'approved', 'rejected') THEN st := b.status;
  ELSE
    st := CASE WHEN c.s_open > 0 AND c.s_ok + c.s_rej = 0 THEN 'in_approval' WHEN c.s_open > 0 THEN 'partially_approved'
               WHEN c.s_ok > 0 THEN 'approved' ELSE 'rejected' END;
  END IF;
  RETURN jsonb_build_object('status', st, 'c_create', c.c_create, 'c_update', c.c_update, 'c_unchanged', c.c_unchanged, 'c_error', c.c_error,
    'c_pending', c.c_pending, 'c_approved', c.c_approved, 'c_rejected', c.c_rejected, 'c_held', c.c_held, 'c_saved', c.c_saved,
    'c_duplicate', c.c_duplicate, 'c_overridden', c.c_overridden, 'c_skipped', c.c_skipped, 'c_admin_approved', c.c_admin_approved, 'c_incomplete', c.c_incomplete);
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imp_existing_mode(text)', 'imp_existing_policy_json()', 'admin_set_imp_existing_policy(text, jsonb, text, integer)', 'imp_set_row_action(uuid, uuid, text, text)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
ALTER FUNCTION imp_batch_counts(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION imp_batch_counts(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION imp_batch_counts(uuid) TO pmis_app; END IF;
END $$;
ALTER FUNCTION imp_stage_register_row(text, jsonb, jsonb, jsonb, uuid, text, integer[], integer[], integer[], integer[]) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION imp_stage_register_row(text, jsonb, jsonb, jsonb, uuid, text, integer[], integer[], integer[], integer[]) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION imp_stage_register_row(text, jsonb, jsonb, jsonb, uuid, text, integer[], integer[], integer[], integer[]) TO pmis_app; END IF;
END $$;
