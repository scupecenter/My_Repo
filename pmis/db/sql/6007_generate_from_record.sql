-- 6007 (spec: docs/plans/spec-generate-from-record.md): a document generated from an approved register record.
-- Additive only: one nullable column, one relaxed NOT NULL with a CHECK, four new functions. No existing function, grant, role or default changes.
--   * library_generated_docs.register_entity_id (nullable, no FK: register_records.entity_id is not unique) and task_id nullable with a CHECK that one is set.
--   * lib_record_context / lib_check_generate_record / lib_preview_record / lib_generate_record.
-- Rights: the "library.forms" create grant for the record's region only. The record must be approved and current. Data reset: library_generated_docs stays
-- DELETE in the documents part (no new table).

ALTER TABLE library_generated_docs ADD COLUMN IF NOT EXISTS register_entity_id uuid;
ALTER TABLE library_generated_docs ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE library_generated_docs ADD CONSTRAINT library_generated_docs_owner_check CHECK (task_id IS NOT NULL OR register_entity_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS library_generated_docs_record_idx ON library_generated_docs (register_entity_id, doc_type_id, generated_at DESC) WHERE register_entity_id IS NOT NULL;
COMMENT ON COLUMN library_generated_docs.register_entity_id IS '6007: the logical register record this document was generated from (NULL for a task document).';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT (register_entity_id) ON library_generated_docs TO pmis_app;
  END IF;
END $$;
GRANT SELECT ON register_records, register_fields TO pmis_definer;

-- The JSON of a generated document: the task join becomes a LEFT JOIN (a record document has no task) and register_entity_id is added. Same keys otherwise.
CREATE OR REPLACE FUNCTION lib_generated_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', g.id, 'number', g.number, 'status', g.status, 'template_id', g.template_id, 'template_code', t.code, 'template_version', t.version,
    'site_id', g.site_id, 'site_code', s.site_code, 'region_id', g.region_id, 'task_id', g.task_id, 'task_code', td.code, 'register_entity_id', g.register_entity_id,
    'doc_code', dt.code, 'remarks', g.remarks, 'sha256', g.sha256, 'size_bytes', coalesce(octet_length(g.html), 0),
    'generated_by', public.wfe_user_ref(g.generated_by), 'generated_at', g.generated_at,
    'void_reason', g.void_reason, 'voided_by', public.wfe_user_ref(g.voided_by), 'voided_at', g.voided_at, 'slot_id', g.slot_id, 'signing_status', (SELECT r.status FROM public.library_generated_signing_requests r WHERE r.generated_doc_id = g.id), 'signing_request_id', (SELECT r.id FROM public.library_generated_signing_requests r WHERE r.generated_doc_id = g.id)
  FROM public.library_generated_docs g
  JOIN public.library_form_templates t ON t.id = g.template_id
  JOIN public.sites s ON s.id = g.site_id
  LEFT JOIN public.task_instances ti ON ti.id = g.task_id
  LEFT JOIN public.task_definitions td ON td.id = ti.task_def_id
  JOIN public.document_types dt ON dt.id = g.doc_type_id
  WHERE g.id = p_id
$$;

-- The record part of a form context: register, status, level, approval date and the active fields by code (text values; dates YYYY-MM-DD).
CREATE OR REPLACE FUNCTION lib_record_context(p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE; f jsonb;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE entity_id = p_entity AND is_current AND state = 'approved';
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  SELECT coalesce(jsonb_object_agg(rf.code, coalesce(r.data ->> rf.code, '')), '{}'::jsonb) INTO f
    FROM public.register_fields rf WHERE rf.register_key = r.register_key AND rf.is_active;
  RETURN jsonb_build_object('register_key', r.register_key, 'entity_id', r.entity_id, 'status', r.state, 'level', r.current_level,
    'version_no', r.version_no, 'approved_at', to_char(r.approved_at, 'YYYY-MM-DD'), 'fields', f);
END $$;

CREATE OR REPLACE FUNCTION lib_check_generate_record(p_template uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.library_form_templates%ROWTYPE; r public.register_records%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.library_form_templates WHERE id = p_template;
  IF NOT FOUND OR t.status <> 'approved' THEN PERFORM public.lib_err('not_found', 'The form does not exist or is not approved.'); END IF;
  SELECT * INTO r FROM public.register_records WHERE entity_id = p_entity ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND OR r.site_id IS NULL OR NOT public.app_region_check(r.region_id) THEN
    PERFORM public.lib_err('not_found', 'The record does not exist or is not visible to you.');
  END IF;
  regs := public.wf_actor_regions('library.forms', 'create'::"PermissionAction");
  IF NOT (regs IS NULL OR r.region_id = ANY (regs)) THEN
    PERFORM public.lib_err('not_eligible_holder', 'Only a holder of "Documents: generate" for the region generates a document from a record.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.entity_id = p_entity AND x.is_current AND x.state = 'approved') THEN
    PERFORM public.lib_err('validation_failed', 'record_not_approved: the record must be approved before its document is generated.');
  END IF;
  RETURN jsonb_build_object('template', t.id, 'site', r.site_id, 'region_id', r.region_id, 'entity', p_entity);
END $$;

CREATE OR REPLACE FUNCTION lib_preview_record(p_template uuid, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb; t public.library_form_templates%ROWTYPE;
BEGIN
  c := public.lib_check_generate_record(p_template, p_entity);
  SELECT * INTO t FROM public.library_form_templates WHERE id = p_template;
  RETURN jsonb_build_object('data', public.lib_form_context(p_template, (c ->> 'site')::uuid, NULL, 'PREVIEW', NULL) || jsonb_build_object('record', public.lib_record_context(p_entity)),
                            'html', t.html, 'bindings', t.bindings, 'task_id', NULL, 'template', public.lib_form_template_json(p_template));
END $$;

CREATE OR REPLACE FUNCTION lib_generate_record(p_template uuid, p_entity uuid, p_remarks text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb; t public.library_form_templates%ROWTYPE; gid uuid := gen_random_uuid(); num text; ctx jsonb; sid uuid; rid integer;
BEGIN
  IF p_remarks IS NOT NULL AND char_length(p_remarks) > 1000 THEN
    PERFORM public.lib_err('validation_failed', 'Remarks are at most 1000 characters.', public.reg_err_item('/remarks', 'invalid', 'At most 1000 characters.'));
  END IF;
  c := public.lib_check_generate_record(p_template, p_entity);
  sid := (c ->> 'site')::uuid; rid := (c ->> 'region_id')::integer;
  SELECT * INTO t FROM public.library_form_templates WHERE id = p_template;
  num := public.doc_next_number((SELECT key FROM public.doc_sequences WHERE form_code = t.code AND is_active), NULL, 'library_generated_doc', gid);
  IF num IS NULL THEN PERFORM public.lib_err('invalid_transition', 'The form has no active numbering sequence: approve the form again in Settings > Documents > Form templates.'); END IF;
  ctx := public.lib_form_context(p_template, sid, NULL, num, nullif(btrim(coalesce(p_remarks, '')), '')) || jsonb_build_object('record', public.lib_record_context(p_entity));
  INSERT INTO public.library_generated_docs (id, template_id, number, site_id, region_id, task_id, register_entity_id, doc_type_id, status, remarks, data, generated_by)
  VALUES (gid, t.id, num, sid, rid, NULL, p_entity, t.doc_type_id, 'generated', nullif(btrim(coalesce(p_remarks, '')), ''), ctx, public.app_actor());
  -- Item 14: the generated document lands in its slot, then enters the signing journey (settings-driven).
  PERFORM public.lib_generated_land_and_sign(gid);
  PERFORM public.log_audit_write('library_document_generate', 'library_generated_doc', gid::text, NULL,
    jsonb_build_object('number', num, 'template', t.code, 'template_version', t.version, 'register_entity_id', p_entity, 'doc_type_id', t.doc_type_id), NULL, sid, rid);
  RETURN jsonb_build_object('id', gid, 'number', num, 'data', ctx, 'html', t.html, 'bindings', t.bindings);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Trust item 14: generation only from an approved record (lib_check_generate_record above, unchanged), landing in
-- a document slot, then a signing journey. Settings library.generate_signing: enabled, assurance 0..3 (0 = honest
-- acknowledgement only, never a gate for mandatory types), due_days, bulk_enabled, bulk_max, per-type overrides.
-- Completion requires a current signed copy in the slot (assurance >= 1); voided/expired requests refuse.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.library_generated_docs ADD COLUMN IF NOT EXISTS slot_id uuid REFERENCES public.document_slots (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS library_generated_docs_slot_idx ON public.library_generated_docs (slot_id) WHERE slot_id IS NOT NULL;

CREATE TABLE public.library_generated_signing_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generated_doc_id uuid NOT NULL UNIQUE REFERENCES public.library_generated_docs (id) ON DELETE RESTRICT,
  slot_id uuid NOT NULL REFERENCES public.document_slots (id) ON DELETE RESTRICT,
  register_entity_id uuid,
  doc_type_id uuid NOT NULL REFERENCES public.document_types (id) ON DELETE RESTRICT,
  site_id uuid NOT NULL,
  region_id integer NOT NULL,
  assurance integer NOT NULL DEFAULT 1 CHECK (assurance BETWEEN 0 AND 3),
  status text NOT NULL DEFAULT 'awaiting_signature'
    CHECK (status IN ('awaiting_signature', 'signed', 'acknowledged', 'voided', 'expired')),
  requested_by uuid NOT NULL REFERENCES public.users (id),
  due_at timestamptz NOT NULL DEFAULT now() + interval '14 days',
  signed_by uuid REFERENCES public.users (id),
  signed_at timestamptz,
  completion_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX library_generated_signing_status_idx ON public.library_generated_signing_requests (status, due_at);
COMMENT ON TABLE public.library_generated_signing_requests IS '6007/item14: signing journey of a document generated from an approved record, after it lands in its slot.';
ALTER TABLE public.library_generated_signing_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_generated_signing_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.library_generated_signing_requests;
CREATE POLICY rls_definer ON public.library_generated_signing_requests FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON public.library_generated_signing_requests TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.document_slots TO pmis_definer;
GRANT UPDATE (slot_id) ON public.library_generated_docs TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT (slot_id) ON public.library_generated_docs TO pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION lib_generate_signing_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', true, 'assurance', 1, 'due_days', 14,
                            'bulk_enabled', false, 'bulk_max', 50, 'overrides', '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION lib_generate_signing_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'generate signing: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'library.generate_signing';
  RETURN public.lib_generate_signing_seed() || coalesce(s.value -> 'config', '{}'::jsonb)
      || jsonb_build_object('version', coalesce((s.value ->> 'version')::integer, 0));
END $$;

CREATE OR REPLACE FUNCTION lib_generate_signing_cfg(p_doc_type uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.lib_generate_signing_seed()
      || coalesce((SELECT s.value -> 'config' FROM public.settings s WHERE s.key = 'library.generate_signing'), '{}'::jsonb)
      || coalesce((SELECT s.value -> 'config' -> 'overrides' -> p_doc_type::text FROM public.settings s WHERE s.key = 'library.generate_signing'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION admin_set_lib_generate_signing(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; iv integer; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('library.generate_signing', jsonb_build_object('config', public.lib_generate_signing_seed(), 'version', 0),
          'Item 14: signing journey after generation from an approved record - enabled, assurance 0..3, due days, bulk (migration 6007).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'library.generate_signing' FOR UPDATE;
  cur := public.lib_generate_signing_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'assurance', 'due_days', 'bulk_enabled', 'bulk_max', 'overrides') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF p_body ? 'assurance' AND ((p_body ->> 'assurance') !~ '^[0-3]$') THEN
    errs := errs || public.reg_err_item('/assurance', 'out_of_range', 'Assurance 0 to 3.');
  END IF;
  IF p_body ? 'due_days' AND ((p_body ->> 'due_days') !~ '^[0-9]{1,3}$' OR (p_body ->> 'due_days')::integer NOT BETWEEN 1 AND 365) THEN
    errs := errs || public.reg_err_item('/due_days', 'out_of_range', 'Whole days from 1 to 365.');
  END IF;
  IF p_body ? 'bulk_max' AND ((p_body ->> 'bulk_max') !~ '^[0-9]{1,3}$' OR (p_body ->> 'bulk_max')::integer NOT BETWEEN 1 AND 500) THEN
    errs := errs || public.reg_err_item('/bulk_max', 'out_of_range', 'Whole number from 1 to 500.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled', 'bulk_enabled'] LOOP
    IF p_body ? k AND jsonb_typeof(p_body -> k) IS DISTINCT FROM 'boolean' THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'library.generate_signing';
  UPDATE public.settings SET value = jsonb_build_object('config', (cur - 'version') || p_body, 'version', iv + 1),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'library.generate_signing';
  res := public.lib_generate_signing_json();
  PERFORM public.log_audit_write('lib_generate_signing_update', 'setting', 'library.generate_signing',
    cur - 'version', res - 'version', btrim(p_reason));
  RETURN res;
END $$;

CREATE TRIGGER b_settings_gensign_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'library.generate_signing') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gensign_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'library.generate_signing' OR NEW.key = 'library.generate_signing') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gensign_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'library.generate_signing') EXECUTE FUNCTION settings_guarded_keys();

-- Land a generated record document in its slot (existing register slot of the same type, else a new missing slot)
-- and open its signing request + central notice. Idempotent per generated document.
CREATE OR REPLACE FUNCTION lib_generated_land_and_sign(p_generated uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE; cfg jsonb; v_slot uuid; v_reg text; rid uuid;
BEGIN
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_generated;
  IF NOT FOUND OR g.register_entity_id IS NULL THEN RETURN NULL; END IF;
  cfg := public.lib_generate_signing_cfg(g.doc_type_id);
  SELECT id INTO v_slot FROM public.document_slots
   WHERE register_entity_id = g.register_entity_id AND doc_type_id = g.doc_type_id
   ORDER BY created_at DESC LIMIT 1;
  IF v_slot IS NULL THEN
    SELECT register_key INTO v_reg FROM public.register_records
     WHERE entity_id = g.register_entity_id AND is_current LIMIT 1;
    INSERT INTO public.document_slots (site_id, region_id, doc_type_id, status, register_entity_id, register_key)
    VALUES (g.site_id, g.region_id, g.doc_type_id, 'missing'::public."DocStatus", g.register_entity_id, v_reg)
    RETURNING id INTO v_slot;
  END IF;
  UPDATE public.library_generated_docs SET slot_id = v_slot WHERE id = g.id;
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN jsonb_build_object('slot_id', v_slot, 'signing_status', NULL);
  END IF;
  INSERT INTO public.library_generated_signing_requests
    (generated_doc_id, slot_id, register_entity_id, doc_type_id, site_id, region_id, assurance, requested_by, due_at)
  VALUES (g.id, v_slot, g.register_entity_id, g.doc_type_id, g.site_id, g.region_id,
          coalesce((cfg ->> 'assurance')::integer, 1), public.app_actor(),
          now() + make_interval(days => coalesce((cfg ->> 'due_days')::integer, 14)))
  ON CONFLICT (generated_doc_id) DO NOTHING
  RETURNING id INTO rid;
  IF rid IS NOT NULL THEN
    PERFORM public.log_audit_write('library_signing_request', 'library_generated_signing_request', rid::text, NULL,
      jsonb_build_object('generated_doc_id', g.id, 'slot_id', v_slot, 'number', g.number,
                         'assurance', coalesce((cfg ->> 'assurance')::integer, 1)), NULL, g.site_id, g.region_id);
    PERFORM public.notify_one(public.app_actor(), 'system',
      'Generated document ' || g.number || ' awaits signing',
      'The document generated from the approved record landed in its slot. Upload the signed copy to complete the signing journey.',
      '/library/archive', NULL, g.region_id, NULL, 'title', NULL);
  END IF;
  RETURN jsonb_build_object('slot_id', v_slot, 'signing_request_id', rid, 'signing_status', 'awaiting_signature');
END $$;

-- Complete the journey. Assurance 0: an honest acknowledgement with a reason (never presented as a signature).
-- Assurance >= 1: the slot must hold a current signed copy; without one this refuses (negative path).
CREATE OR REPLACE FUNCTION lib_generated_signing_complete(p_request uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r public.library_generated_signing_requests%ROWTYPE; g public.library_generated_docs%ROWTYPE; v_file uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'generate signing: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.library_generated_signing_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_read(false, r.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO g FROM public.library_generated_docs WHERE id = r.generated_doc_id;
  IF g.status = 'voided' THEN
    UPDATE public.library_generated_signing_requests SET status = 'voided', updated_at = now() WHERE id = p_request;
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The generated document is voided: its signing journey is closed.'));
  END IF;
  IF r.status <> 'awaiting_signature' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an awaiting signing request is completed.'));
  END IF;
  IF r.due_at < now() THEN
    UPDATE public.library_generated_signing_requests SET status = 'expired', updated_at = now() WHERE id = p_request;
    PERFORM public.notify_one(r.requested_by, 'system', 'Signing request expired for ' || g.number,
      'Generate the document again from the approved record to reopen the signing journey.',
      '/library/archive', NULL, r.region_id, NULL, 'none', NULL);
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The signing request has expired.'));
  END IF;
  IF r.assurance >= 1 THEN
    SELECT f.id INTO v_file FROM public.document_files f
     WHERE f.slot_id = r.slot_id AND f.is_current AND f.withdrawn_at IS NULL
       AND coalesce(public.doc_file_marked(f.id, 'signed'), false)
     ORDER BY f.uploaded_at DESC LIMIT 1;
    IF v_file IS NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object(
        'detail', 'No signed copy is in the slot yet: upload the signed copy before completing the signing journey.'));
    END IF;
  END IF;
  UPDATE public.library_generated_signing_requests
     SET status = CASE WHEN r.assurance = 0 THEN 'acknowledged' ELSE 'signed' END,
         signed_by = actor, signed_at = clock_timestamp(), completion_reason = btrim(p_reason), updated_at = now()
   WHERE id = p_request;
  PERFORM public.log_audit_write('library_signing_complete', 'library_generated_signing_request', p_request::text, NULL,
    jsonb_build_object('generated_doc_id', g.id, 'slot_id', r.slot_id, 'assurance', r.assurance, 'file_id', v_file),
    btrim(p_reason), r.site_id, r.region_id);
  PERFORM public.notify_one(r.requested_by, 'system',
    CASE WHEN r.assurance = 0 THEN 'Generated document acknowledged: ' ELSE 'Generated document signed: ' END || g.number,
    btrim(p_reason), '/library/archive', NULL, r.region_id, NULL, 'none', NULL);
  RETURN jsonb_build_object('id', r.id, 'status', CASE WHEN r.assurance = 0 THEN 'acknowledged' ELSE 'signed' END,
                            'slot_id', r.slot_id, 'generated_doc_id', g.id, 'assurance', r.assurance);
END $$;

-- Bulk generation from approved records only: settings-gated, capped, all-or-nothing (one unapproved record
-- rolls the whole batch back through lib_check_generate_record inside lib_generate_record).
CREATE OR REPLACE FUNCTION lib_generate_record_bulk(p_template uuid, p_entities uuid[], p_remarks text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; e uuid; items jsonb := '[]'::jsonb; one jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'generate signing: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.lib_generate_signing_seed()
      || coalesce((SELECT s.value -> 'config' FROM public.settings s WHERE s.key = 'library.generate_signing'), '{}'::jsonb);
  IF coalesce((cfg ->> 'bulk_enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Bulk generation is not enabled in Settings > Library generate signing.'));
  END IF;
  IF p_entities IS NULL OR cardinality(p_entities) = 0 OR cardinality(p_entities) > coalesce((cfg ->> 'bulk_max')::integer, 50) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/record_ids', 'out_of_range', 'Between 1 and the configured bulk maximum.')));
  END IF;
  FOREACH e IN ARRAY p_entities LOOP
    one := public.lib_generate_record(p_template, e, p_remarks);
    items := items || jsonb_build_array(jsonb_build_object('id', one -> 'id', 'number', one -> 'number', 'record_id', e));
  END LOOP;
  RETURN jsonb_build_object('items', items, 'count', jsonb_array_length(items));
END $$;

DO $$
DECLARE f text; def text;
BEGIN
  FOREACH f IN ARRAY ARRAY['lib_generate_signing_seed()', 'lib_generate_signing_json()', 'lib_generate_signing_cfg(uuid)',
    'admin_set_lib_generate_signing(jsonb,text,integer)', 'lib_generated_land_and_sign(uuid)',
    'lib_generated_signing_complete(uuid,text)', 'lib_generate_record_bulk(uuid,uuid[],text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION lib_generate_signing_json(), admin_set_lib_generate_signing(jsonb, text, integer),
      lib_generated_signing_complete(uuid, text), lib_generate_record_bulk(uuid, uuid[], text) TO pmis_app;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position(chr(39) || 'library_generated_signing_requests' || chr(39) IN def) = 0 THEN
    IF position(chr(39) || 'legal_holds' || chr(39) IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: legal_holds anchor not found'; END IF;
    EXECUTE replace(def, chr(39) || 'legal_holds' || chr(39),
      chr(39) || 'legal_holds' || chr(39) || ', ' || chr(39) || 'library_generated_signing_requests' || chr(39));
  END IF;
END $$;
