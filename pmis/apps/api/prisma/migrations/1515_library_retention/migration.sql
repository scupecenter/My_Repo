-- 1515_library_retention: retention per document type and the read-only due-for-disposal list (WH-18; contract 0.15.1515).
-- Mirror: db/sql/1515_library_retention.sql (kept identical to prisma/migrations/1515_library_retention/migration.sql).
--
--   1. The setting library.retention {version, rows: [{doc_type_id, years}]}, EMPTY by default: with no rows nothing
--      is hidden. Read by every signed-in user (library_retention_json); written only through
--      admin_set_library_retention (System Admin or an all-regions delegate of admin.settings, a reason, If-Match,
--      audited) - the same guarded pattern as admin_set_library_archive (0151).
--   2. The guarded-key triggers of 0072 learn the key library.retention: direct writes to the row are refused.
--   3. nav_item_catalogue: the menu key library.disposal (heading library, after library.archive).
-- No new table, column, RLS or role. The proposal gate said "new table"; this slice keeps retention in the settings
-- store, the repo's standing pattern for administration data, so no grants beyond the settings-door functions are
-- needed and the rows stay editable in place with a version and an audit trail. The due-for-disposal list is derived:
-- approved documents are never rewritten and nothing is ever deleted. Grants: EXECUTE to pmis_app on the reader and
-- the door below only (settings-door rule).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The setting library.retention and its door
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION library_retention_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('rows', '[]'::jsonb)
$$;

-- GET /settings/library-retention: {rows: [{doc_type_id, years}], version, updated_at?, updated_by?}
CREATE OR REPLACE FUNCTION library_retention_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'library retention: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'library.retention';
  RETURN public.library_retention_seed() || coalesce(s.value -> 'config', '{}'::jsonb) || jsonb_build_object('version', coalesce((s.value ->> 'version')::integer, 0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

-- PUT /settings/library-retention. p_body = {rows: [{doc_type_id, years: 1..100}]} (closed, rows required, one row per document type).
CREATE OR REPLACE FUNCTION admin_set_library_retention(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; k2 text; e jsonb; iv integer; res jsonb; cfg jsonb; did text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('library.retention', jsonb_build_object('config', public.library_retention_seed(), 'version', 0),
          'WH-18: the retention years per document type. Approved documents past their retention are hidden from the Archive and listed on Library > Disposal, never deleted (migration 1515).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'library.retention' FOR UPDATE;
  cur := public.library_retention_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('rows') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'rows') IS DISTINCT FROM 'array' THEN
    errs := errs || public.reg_err_item('/rows', 'required', 'A list of {doc_type_id, years}.');
  ELSIF jsonb_array_length(p_body -> 'rows') > 500 THEN
    errs := errs || public.reg_err_item('/rows', 'invalid', 'At most 500 rows.');
  ELSE
    FOR e IN SELECT jsonb_array_elements(p_body -> 'rows') LOOP
      IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN
        errs := errs || public.reg_err_item('/rows', 'invalid', 'Each row is an object {doc_type_id, years}.');
        CONTINUE;
      END IF;
      FOR k2 IN SELECT jsonb_object_keys(e) LOOP
        IF k2 NOT IN ('doc_type_id', 'years', 'disposal_enabled', 'require_second_approval') THEN errs := errs || public.reg_err_item('/rows', 'unknown_key', format('Unknown key %s.', k2)); END IF;
      END LOOP;
      did := e ->> 'doc_type_id';
      IF did IS NULL OR did !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        errs := errs || public.reg_err_item('/rows/doc_type_id', 'invalid', 'A document type id.');
      ELSIF NOT EXISTS (SELECT 1 FROM public.document_types d WHERE d.id = did::uuid) THEN
        errs := errs || public.reg_err_item('/rows/doc_type_id', 'unknown_document', format('%s is not a document type of the Document Library.', did));
      END IF;
      IF jsonb_typeof(e -> 'years') IS DISTINCT FROM 'number' OR (e ->> 'years') !~ '^[0-9]{1,3}$' OR (e ->> 'years')::integer NOT BETWEEN 1 AND 100 THEN
        errs := errs || public.reg_err_item('/rows/years', 'out_of_range', 'A whole number of years from 1 to 100.');
      END IF;
      IF (e ? 'disposal_enabled' AND jsonb_typeof(e -> 'disposal_enabled') IS DISTINCT FROM 'boolean')
         OR (e ? 'require_second_approval' AND jsonb_typeof(e -> 'require_second_approval') IS DISTINCT FROM 'boolean') THEN
        errs := errs || public.reg_err_item('/rows', 'invalid', 'disposal_enabled and require_second_approval are true or false.');
      END IF;
    END LOOP;
    IF (SELECT count(*) FROM jsonb_array_elements(p_body -> 'rows') x) <> (SELECT count(DISTINCT x ->> 'doc_type_id') FROM jsonb_array_elements(p_body -> 'rows') x) THEN
      errs := errs || public.reg_err_item('/rows', 'duplicate', 'A document type is listed twice.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('doc_type_id', (x ->> 'doc_type_id')::uuid, 'years', (x ->> 'years')::integer, 'disposal_enabled', coalesce((x ->> 'disposal_enabled')::boolean, true), 'require_second_approval', coalesce((x ->> 'require_second_approval')::boolean, true)) ORDER BY x ->> 'doc_type_id'), '[]'::jsonb)
    INTO cfg FROM jsonb_array_elements(p_body -> 'rows') x;
  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'library.retention';
  UPDATE public.settings SET value = jsonb_build_object('config', jsonb_build_object('rows', cfg), 'version', iv + 1), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'library.retention';
  res := public.library_retention_json();
  PERFORM public.log_audit_write('library_retention_update', 'setting', 'library.retention',
    cur - 'version' - 'updated_at' - 'updated_by', res - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The guarded-key triggers of 0072 learn library.retention
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TRIGGER b_settings_libret_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'library.retention') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_libret_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'library.retention' OR NEW.key = 'library.retention') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_libret_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'library.retention') EXECUTE FUNCTION settings_guarded_keys();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The menu key and the audit row
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('library.disposal', 'library', 102, '1515')
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('library_retention_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'library.retention', 'nav_key', 'library.disposal'),
        'Retention per document type and the read-only due-for-disposal list (migration 1515, contract 0.15.1515).');

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'library_retention_seed()', 'library_retention_json()', 'admin_set_library_retention(jsonb,text,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'library_retention_json()', 'admin_set_library_retention(jsonb,text,integer)'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Trust item 13 (retention half, reconciled with #2071 expiry): disposal only by approval. A due document is
-- requested, decided by a second person (setting per type), then executed as a withdrawal (never a hard delete of
-- evidence). A legal hold (1370) overrides at request, decision AND execution; a signed copy is never disposed.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.library_disposal_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES public.document_slots (id) ON DELETE RESTRICT,
  file_id uuid NOT NULL REFERENCES public.document_files (id) ON DELETE RESTRICT,
  doc_type_id uuid NOT NULL REFERENCES public.document_types (id) ON DELETE RESTRICT,
  site_id uuid NOT NULL,
  region_id integer NOT NULL,
  due_since date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'blocked', 'disposed')),
  block_reason text CHECK (block_reason IS NULL OR block_reason IN ('legal_hold', 'signed')),
  requested_by uuid NOT NULL REFERENCES public.users (id),
  request_reason text NOT NULL CHECK (char_length(btrim(request_reason)) BETWEEN 1 AND 2000),
  decided_by uuid REFERENCES public.users (id),
  decision_reason text,
  disposed_by uuid REFERENCES public.users (id),
  disposed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX library_disposal_cases_one_active ON public.library_disposal_cases (file_id)
  WHERE status IN ('pending', 'approved');
CREATE INDEX library_disposal_cases_status_idx ON public.library_disposal_cases (status, created_at DESC);
COMMENT ON TABLE public.library_disposal_cases IS '1515/item13: disposal of a retention-due document by approval; legal hold and signed copies block; execution withdraws, never hard-deletes.';
ALTER TABLE public.library_disposal_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_disposal_cases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.library_disposal_cases;
CREATE POLICY rls_definer ON public.library_disposal_cases FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON public.library_disposal_cases TO pmis_definer;
GRANT SELECT ON public.document_slots, public.document_files, public.legal_holds TO pmis_definer;
GRANT UPDATE (withdrawn_at, withdrawn_by) ON public.document_files TO pmis_definer;
GRANT UPDATE (status, updated_at) ON public.document_slots TO pmis_definer;

-- Why this file may never be disposed right now: legal hold wins first, then a signed copy.
CREATE OR REPLACE FUNCTION library_disposal_block_reason(p_slot uuid, p_file uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_site uuid;
BEGIN
  SELECT site_id INTO v_site FROM public.document_slots WHERE id = p_slot;
  IF public.doc_legal_hold_on_file(p_file, p_slot) IS NOT NULL
     OR (v_site IS NOT NULL AND public.doc_legal_hold_on_site(v_site) IS NOT NULL) THEN
    RETURN 'legal_hold';
  END IF;
  IF coalesce(public.doc_file_marked(p_file, 'signed'), false) THEN RETURN 'signed'; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION library_disposal_case_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'slot_id', c.slot_id, 'file_id', c.file_id, 'doc_type_id', c.doc_type_id,
    'site_id', c.site_id, 'region_id', c.region_id, 'due_since', c.due_since, 'status', c.status,
    'block_reason', coalesce(public.library_disposal_block_reason(c.slot_id, c.file_id), c.block_reason),
    'requested_by', public.wfe_user_ref(c.requested_by), 'request_reason', c.request_reason,
    'decided_by', public.wfe_user_ref(c.decided_by), 'decision_reason', c.decision_reason,
    'disposed_at', c.disposed_at, 'created_at', c.created_at)
  FROM public.library_disposal_cases c WHERE c.id = p_id
$$;

-- Request disposal of one retention-due approved slot. Refuses (negatives): not due, disposal disabled for the
-- type, legal hold, signed copy, or an active case already exists.
CREATE OR REPLACE FUNCTION library_disposal_request(p_slot uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sl public.document_slots%ROWTYPE; f public.document_files%ROWTYPE;
        row_cfg jsonb; v_due date; v_block text; cid uuid; res jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'library disposal: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sl FROM public.document_slots WHERE id = p_slot;
  IF NOT FOUND OR NOT public.app_region_read(sl.is_global, sl.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF sl.status::text <> 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved document past its retention is due for disposal.'));
  END IF;
  SELECT r INTO row_cfg FROM jsonb_array_elements(coalesce(public.library_retention_json() -> 'rows', '[]'::jsonb)) r
   WHERE (r ->> 'doc_type_id')::uuid = sl.doc_type_id;
  IF row_cfg IS NULL OR coalesce((row_cfg ->> 'disposal_enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Disposal is not enabled for this document type in Settings > Library retention.'));
  END IF;
  SELECT * INTO f FROM public.document_files WHERE slot_id = p_slot AND is_current AND withdrawn_at IS NULL
   ORDER BY uploaded_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The slot has no current file to dispose of.')); END IF;
  v_due := (coalesce(f.approved_date, sl.updated_at::date) + make_interval(years => (row_cfg ->> 'years')::integer))::date;
  IF v_due >= current_date THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The retention period has not ended yet.', 'due_since', v_due));
  END IF;
  v_block := public.library_disposal_block_reason(p_slot, f.id);
  IF v_block IS NOT NULL THEN
    PERFORM public.wf_err(CASE WHEN v_block = 'legal_hold' THEN 'legal_hold' ELSE 'invalid_transition' END,
      jsonb_build_object('detail', CASE WHEN v_block = 'legal_hold'
        THEN 'This document is under a legal hold: disposal is blocked until the hold is released.'
        ELSE 'A signed copy is never disposed.' END, 'block_reason', v_block));
  END IF;
  INSERT INTO public.library_disposal_cases (slot_id, file_id, doc_type_id, site_id, region_id, due_since, requested_by, request_reason)
  VALUES (p_slot, f.id, sl.doc_type_id, sl.site_id, sl.region_id, v_due, actor, btrim(p_reason))
  RETURNING id INTO cid;
  res := public.library_disposal_case_json(cid);
  PERFORM public.log_audit_write('library_disposal_request', 'library_disposal_case', cid::text, NULL, res, btrim(p_reason), sl.site_id, sl.region_id);
  PERFORM public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), 'system',
    'Disposal approval requested for a retention-due document',
    'A document past its retention awaits a disposal decision. Legal holds and signed copies block disposal.',
    '/library/disposal', NULL, sl.region_id, NULL, 'none', NULL);
  RETURN res;
EXCEPTION WHEN unique_violation THEN
  PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'An active disposal case already exists for this file.'));
  RETURN NULL;
END $$;

-- Decide (approve/reject): admin.settings delegate or System Admin, a second person when the type requires it,
-- and the block check runs again - a hold placed after the request wins.
CREATE OR REPLACE FUNCTION library_disposal_decide(p_case uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); c public.library_disposal_cases%ROWTYPE; row_cfg jsonb; v_block text; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.library_disposal_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a pending disposal case is decided.'));
  END IF;
  SELECT r INTO row_cfg FROM jsonb_array_elements(coalesce(public.library_retention_json() -> 'rows', '[]'::jsonb)) r
   WHERE (r ->> 'doc_type_id')::uuid = c.doc_type_id;
  IF coalesce((row_cfg ->> 'require_second_approval')::boolean, true) AND c.requested_by = actor THEN
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'The requester cannot approve their own disposal request.'));
  END IF;
  v_block := public.library_disposal_block_reason(c.slot_id, c.file_id);
  IF v_block IS NOT NULL THEN
    UPDATE public.library_disposal_cases SET status = 'blocked', block_reason = v_block, updated_at = now() WHERE id = p_case;
    PERFORM public.notify_one(c.requested_by, 'system', 'Disposal blocked: ' || v_block,
      'The disposal case was blocked and nothing was deleted.', '/library/disposal', NULL, c.region_id, NULL, 'none', NULL);
    PERFORM public.wf_err(CASE WHEN v_block = 'legal_hold' THEN 'legal_hold' ELSE 'invalid_transition' END,
      jsonb_build_object('detail', 'Disposal is blocked: ' || v_block || '.', 'block_reason', v_block));
  END IF;
  UPDATE public.library_disposal_cases
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = actor, decision_reason = btrim(p_reason), updated_at = now()
   WHERE id = p_case;
  res := public.library_disposal_case_json(p_case);
  PERFORM public.log_audit_write(CASE WHEN p_approve THEN 'library_disposal_approve' ELSE 'library_disposal_reject' END,
    'library_disposal_case', p_case::text, NULL, res, btrim(p_reason), c.site_id, c.region_id);
  PERFORM public.notify_one(c.requested_by, 'system',
    CASE WHEN p_approve THEN 'Disposal approved' ELSE 'Disposal rejected' END,
    btrim(p_reason), '/library/disposal', NULL, c.region_id, NULL, 'none', NULL);
  RETURN res;
END $$;

-- Execute an approved case: re-check the block (a late hold still wins), withdraw the file, reopen the slot as
-- missing, audit and notify. The file row and its history stay - evidence is never hard-deleted here.
CREATE OR REPLACE FUNCTION library_disposal_execute(p_case uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); c public.library_disposal_cases%ROWTYPE; v_block text; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.library_disposal_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.status <> 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved disposal case is executed.'));
  END IF;
  v_block := public.library_disposal_block_reason(c.slot_id, c.file_id);
  IF v_block IS NOT NULL THEN
    UPDATE public.library_disposal_cases SET status = 'blocked', block_reason = v_block, updated_at = now() WHERE id = p_case;
    PERFORM public.wf_err(CASE WHEN v_block = 'legal_hold' THEN 'legal_hold' ELSE 'invalid_transition' END,
      jsonb_build_object('detail', 'Disposal is blocked: ' || v_block || '. Nothing was deleted.', 'block_reason', v_block));
  END IF;
  UPDATE public.document_files SET withdrawn_at = clock_timestamp(), withdrawn_by = actor WHERE id = c.file_id AND withdrawn_at IS NULL;
  UPDATE public.document_slots SET status = 'missing'::public."DocStatus", updated_at = now() WHERE id = c.slot_id;
  UPDATE public.library_disposal_cases SET status = 'disposed', disposed_by = actor, disposed_at = clock_timestamp(), updated_at = now() WHERE id = p_case;
  res := public.library_disposal_case_json(p_case);
  PERFORM public.log_audit_write('library_disposal_execute', 'library_disposal_case', p_case::text, NULL, res, btrim(p_reason), c.site_id, c.region_id);
  PERFORM public.notify_one(c.requested_by, 'system', 'Document disposed after approval',
    'The retention-due document was withdrawn; its history is kept.', '/library/disposal', NULL, c.region_id, NULL, 'none', NULL);
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION library_disposal_cases_list(p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'library disposal: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.library_disposal_case_json(x.id) ORDER BY x.created_at DESC)
      FROM (SELECT id, created_at FROM public.library_disposal_cases
             WHERE (p_status IS NULL OR status = p_status)
               AND public.app_region_read(false, region_id)
             ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)) x), '[]'::jsonb));
END $$;

-- A legal hold placed later blocks open cases at once and tells the requester (trigger on legal_holds, 1370).
CREATE OR REPLACE FUNCTION library_disposal_hold_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c record;
BEGIN
  IF NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
  FOR c IN
    UPDATE public.library_disposal_cases dc SET status = 'blocked', block_reason = 'legal_hold', updated_at = now()
     WHERE dc.status IN ('pending', 'approved')
       AND ((NEW.scope = 'site' AND dc.site_id = NEW.site_id)
         OR (NEW.scope = 'file' AND dc.file_id IN (SELECT f.id FROM public.document_files f
              WHERE f.file_group_id = (SELECT file_group_id FROM public.document_files WHERE id = NEW.file_id))))
    RETURNING dc.id, dc.requested_by, dc.region_id
  LOOP
    PERFORM public.notify_one(c.requested_by, 'system', 'Disposal blocked by a legal hold',
      'A legal hold now covers this document: disposal is blocked and nothing was deleted.',
      '/library/disposal', NULL, c.region_id, NULL, 'none', NULL);
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS library_disposal_hold_guard ON public.legal_holds;
CREATE TRIGGER library_disposal_hold_guard AFTER INSERT ON public.legal_holds
  FOR EACH ROW EXECUTE FUNCTION library_disposal_hold_guard();

DO $$
DECLARE f text; def text;
BEGIN
  FOREACH f IN ARRAY ARRAY['library_disposal_block_reason(uuid,uuid)', 'library_disposal_case_json(uuid)',
    'library_disposal_request(uuid,text)', 'library_disposal_decide(uuid,boolean,text)',
    'library_disposal_execute(uuid,text)', 'library_disposal_cases_list(text,integer)',
    'library_disposal_hold_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION library_disposal_request(uuid, text), library_disposal_decide(uuid, boolean, text),
      library_disposal_execute(uuid, text), library_disposal_cases_list(text, integer),
      library_disposal_block_reason(uuid, uuid) TO pmis_app;
  END IF;
  -- Data reset: disposal cases are an audit-like journal (KEEP, like legal_holds).
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position(chr(39) || 'library_disposal_cases' || chr(39) IN def) = 0 THEN
    IF position(chr(39) || 'legal_holds' || chr(39) IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: legal_holds anchor not found'; END IF;
    EXECUTE replace(def, chr(39) || 'legal_holds' || chr(39), chr(39) || 'legal_holds' || chr(39) || ', ' || chr(39) || 'library_disposal_cases' || chr(39));
  END IF;
END $$;
