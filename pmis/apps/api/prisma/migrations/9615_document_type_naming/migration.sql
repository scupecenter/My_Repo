-- 9615_document_type_naming: a naming rule per document type (dismantle plan 2026-10-31 section 3: an admin sets the file naming rule
-- per type; fields are code, values are data). New nullable column document_types.naming_rule: a template of text and the tokens
-- {site_code}, {type_code}, {date}, {seq} and {original} (120 characters at most). NULL keeps today's naming, so nothing that exists changes.
-- The rule rides the draft spec JSON (spec.naming_rule), like formats: doc_validate_spec checks it, doc_apply_spec writes it, doc_live_spec
-- returns it, and the version snapshot picks it up through doc_live_spec. All three functions are rebuilt from their live 0047 text with only
-- the naming_rule lines added; doc_apply_spec also gains the admin door its callers already enforce (calc_require_admin, skipped
-- only for migration/seed sessions via app_ctx_legacy so later seed migrations can call it on a fresh database) and an
-- explicit REVOKE of PUBLIC EXECUTE. Additive: no policy, role or placement change; the column is metadata on a config table the app role
-- already reads through the existing doors.
-- Mirror: db/sql/9615_document_type_naming.sql (kept byte-identical to prisma/migrations/9615_document_type_naming/migration.sql).

ALTER TABLE public.document_types ADD COLUMN IF NOT EXISTS naming_rule text;

CREATE OR REPLACE FUNCTION doc_live_spec(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.document_types%ROWTYPE; pl jsonb;
BEGIN
  SELECT * INTO d FROM public.document_types WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(x.p ORDER BY x.k), '[]'::jsonb) INTO pl FROM (SELECT DISTINCT k, p FROM (
    SELECT p.kind::text || ':' || coalesce(td.code, st.code, p.register_key, '') || ':' || coalesce(p.record_type, '') AS k,
           jsonb_build_object('target', p.kind::text, 'ref', coalesce(td.code, st.code, p.register_key))
             || CASE WHEN p.record_type IS NOT NULL THEN jsonb_build_object('record_type', p.record_type) ELSE '{}'::jsonb END AS p
    FROM public.document_type_placements p
    LEFT JOIN public.task_definitions td ON td.id = p.task_def_id
    LEFT JOIN public.snag_types st ON st.id = p.snag_type_id
    WHERE p.doc_type_id = p_id) d) x;
  RETURN jsonb_build_object(
    'kind', CASE WHEN d.form_kind IS NOT NULL THEN 'generated_form' ELSE d.kind::text END, 'form_kind', d.form_kind,
    'name_en', d.name_en, 'name_ar', d.name_ar, 'placements', pl, 'mandatory', d.is_mandatory, 'condition_rule', d.condition_rule,
    'formats', to_jsonb(coalesce(d.formats, ARRAY[]::text[])), 'max_size_mb', d.max_size_mb, 'min_files', d.min_files, 'max_files', d.max_files,
    'photo_rules', d.photo_rules, 'expiry_tracked', d.has_expiry, 'blank_form_file_id', d.blank_form_file_id, 'is_active', d.is_active,
    'naming_rule', d.naming_rule);
END $$;

CREATE OR REPLACE FUNCTION doc_validate_spec(p_spec jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; f text; pl jsonb; idx int := 0; k text; fk text; maxf int; minf int; rt text[];
  denied text[] := ARRAY['exe', 'dll', 'bat', 'cmd', 'com', 'msi', 'scr', 'js', 'vbs', 'ps1', 'sh', 'jar', 'html', 'htm', 'mht', 'mhtml', 'zip', 'rar', '7z', 'gz', 'tar', 'xlsm', 'docm', 'pptm', 'xlam'];
BEGIN
  k := p_spec ->> 'kind';
  IF k IS NULL OR k NOT IN ('scanned_document', 'photo', 'email', 'report', 'excel_template', 'generated_form') THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'Unknown kind.'));
  END IF;
  fk := p_spec ->> 'form_kind';
  IF k = 'generated_form' AND (fk IS NULL OR fk NOT IN ('dn', 'rn', 'pac', 'fac', 'snag_list')) THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/form_kind', 'code', 'required', 'message', 'A generated form needs form_kind (dn, rn, pac, fac or snag_list).'));
  ELSIF k <> 'generated_form' AND fk IS NOT NULL THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/form_kind', 'code', 'invalid', 'message', 'form_kind is only for the kind generated_form.'));
  END IF;
  IF char_length(btrim(coalesce(p_spec ->> 'name_en', ''))) < 2 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/name_en', 'code', 'required', 'message', 'The English name is required (2 characters or more).'));
  END IF;
  IF jsonb_typeof(p_spec -> 'formats') IS DISTINCT FROM 'array' OR jsonb_array_length(p_spec -> 'formats') = 0 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/formats', 'code', 'required', 'message', 'At least one format is required.'));
  ELSE
    FOR f IN SELECT jsonb_array_elements_text(p_spec -> 'formats') LOOP
      IF f !~ '^[a-z0-9]{2,5}$' THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/formats', 'code', 'invalid', 'message', 'A format is a lower-case extension such as pdf.'));
      ELSIF f = ANY (denied) THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/formats', 'code', 'not_allowed', 'message', f || ' files are never accepted (executables, scripts, web pages, archives and macro documents).'));
      END IF;
    END LOOP;
  END IF;
  IF (p_spec ->> 'max_size_mb') IS NULL OR (p_spec ->> 'max_size_mb')::int NOT BETWEEN 1 AND 200 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/max_size_mb', 'code', 'invalid', 'message', 'The size limit is 1 to 200 MB.'));
  END IF;
  minf := coalesce((p_spec ->> 'min_files')::int, 1);
  maxf := (p_spec ->> 'max_files')::int;
  IF minf < 0 OR (maxf IS NOT NULL AND maxf < greatest(minf, 1)) THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/max_files', 'code', 'invalid', 'message', 'max_files must be at least min_files and at least 1.'));
  END IF;
  IF p_spec ->> 'naming_rule' IS NOT NULL THEN
    IF char_length(p_spec ->> 'naming_rule') > 120 OR p_spec ->> 'naming_rule' !~ '^[A-Za-z0-9_{}.-]+$' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/naming_rule', 'code', 'invalid', 'message', 'The naming rule is up to 120 characters of letters, digits, -_. and {tokens}.'));
    ELSE
      FOR f IN SELECT (regexp_matches(p_spec ->> 'naming_rule', '\{([^}]*)\}', 'g'))[1] LOOP
        IF f NOT IN ('site_code', 'type_code', 'date', 'seq', 'original') THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/naming_rule', 'code', 'invalid', 'message', 'Unknown token {' || f || '}; use {site_code}, {type_code}, {date}, {seq} or {original}.'));
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_typeof(p_spec -> 'placements') IS DISTINCT FROM 'array' OR jsonb_array_length(p_spec -> 'placements') = 0 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements', 'code', 'required', 'message', 'Place the document on at least one task, QC type or register.'));
  ELSE
    FOR pl IN SELECT jsonb_array_elements(p_spec -> 'placements') LOOP
      IF pl ->> 'target' = 'task' AND public.doc_task_def_of_code(pl ->> 'ref') IS NULL THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements/' || idx, 'code', 'unknown_task', 'message', 'No task has the code ' || coalesce(pl ->> 'ref', '') || '.'));
      ELSIF pl ->> 'target' = 'qc' AND NOT EXISTS (SELECT 1 FROM public.snag_types WHERE code = pl ->> 'ref') THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements/' || idx, 'code', 'unknown_snag_type', 'message', 'No snag type has the code ' || coalesce(pl ->> 'ref', '') || '.'));
      ELSIF pl ->> 'target' = 'register' AND NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = pl ->> 'ref') THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements/' || idx, 'code', 'unknown_register', 'message', 'No register has the key ' || coalesce(pl ->> 'ref', '') || '.'));
      ELSIF coalesce(pl ->> 'target', '') NOT IN ('task', 'qc', 'register') THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements/' || idx, 'code', 'invalid', 'message', 'target is task, qc or register.'));
      ELSIF pl ? 'record_type' AND pl ->> 'record_type' IS NOT NULL THEN
        IF pl ->> 'target' <> 'register' THEN
          errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements/' || idx || '/record_type', 'code', 'invalid', 'message', 'A record type is only for a register placement.'));
        ELSE
          SELECT d.record_types INTO rt FROM public.register_definitions d WHERE d.register_key = pl ->> 'ref';
          IF NOT ((pl ->> 'record_type') = ANY (coalesce(rt, ARRAY[]::text[]))) THEN
            errs := errs || jsonb_build_array(jsonb_build_object('path', '/placements/' || idx || '/record_type', 'code', 'unknown_record_type',
              'message', 'The register ' || (pl ->> 'ref') || ' has no record type ' || (pl ->> 'record_type') || '.'));
          END IF;
        END IF;
      END IF;
      idx := idx + 1;
    END LOOP;
  END IF;
  IF p_spec ? 'condition_rule' AND jsonb_typeof(p_spec -> 'condition_rule') NOT IN ('object', 'null') THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/condition_rule', 'code', 'invalid', 'message', 'A rule is an object or null.'));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
END $$;

CREATE OR REPLACE FUNCTION doc_apply_spec(p_id uuid, p_spec jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pl jsonb; tdid uuid; sid uuid;
BEGIN
  -- The admin door binds app-role sessions (the runtime callers). A migration/seed session (app_ctx_legacy: the
  -- migrator or a superuser, never pmis_app) has no app actor, and later seed migrations (9787) call this on a fresh
  -- database, so the check is skipped only there.
  IF NOT public.app_ctx_legacy() THEN PERFORM public.calc_require_admin('document_types', true); END IF;
  UPDATE public.document_types SET
    kind = (CASE WHEN p_spec ->> 'kind' = 'generated_form' THEN 'scanned_document' ELSE p_spec ->> 'kind' END)::public."DocKind",
    form_kind = CASE WHEN p_spec ->> 'kind' = 'generated_form' THEN p_spec ->> 'form_kind' ELSE NULL END,
    name_en = p_spec ->> 'name_en', name_ar = p_spec ->> 'name_ar',
    is_mandatory = coalesce((p_spec ->> 'mandatory')::boolean, true),
    condition_rule = CASE WHEN jsonb_typeof(p_spec -> 'condition_rule') = 'object' THEN p_spec -> 'condition_rule' ELSE NULL END,
    formats = ARRAY(SELECT jsonb_array_elements_text(p_spec -> 'formats')),
    max_size_mb = coalesce((p_spec ->> 'max_size_mb')::int, 20), min_files = coalesce((p_spec ->> 'min_files')::int, 1),
    max_files = (p_spec ->> 'max_files')::int,
    photo_rules = CASE WHEN jsonb_typeof(p_spec -> 'photo_rules') = 'object' THEN p_spec -> 'photo_rules' ELSE NULL END,
    has_expiry = coalesce((p_spec ->> 'expiry_tracked')::boolean, false),
    blank_form_file_id = (p_spec ->> 'blank_form_file_id')::uuid,
    is_active = coalesce((p_spec ->> 'is_active')::boolean, true),
    naming_rule = nullif(btrim(coalesce(p_spec ->> 'naming_rule', '')), ''), updated_at = now()
  WHERE id = p_id;
  DELETE FROM public.document_type_placements WHERE doc_type_id = p_id;
  FOR pl IN SELECT jsonb_array_elements(p_spec -> 'placements') LOOP
    IF pl ->> 'target' = 'task' THEN
      tdid := public.doc_task_def_of_code(pl ->> 'ref');
      IF tdid IS NOT NULL THEN INSERT INTO public.document_type_placements (doc_type_id, kind, task_def_id) VALUES (p_id, 'task', tdid); END IF;
    ELSIF pl ->> 'target' = 'qc' THEN
      SELECT id INTO sid FROM public.snag_types WHERE code = pl ->> 'ref';
      IF sid IS NOT NULL THEN INSERT INTO public.document_type_placements (doc_type_id, kind, snag_type_id) VALUES (p_id, 'qc', sid); END IF;
    ELSE
      INSERT INTO public.document_type_placements (doc_type_id, kind, register_key, record_type) VALUES (p_id, 'register', pl ->> 'ref', nullif(pl ->> 'record_type', ''));
    END IF;
  END LOOP;
END $$;

-- A definer writer is never PUBLIC: doc_apply_spec is callable only with the admin door above (its runtime callers,
-- admin_save_document_type and admin_publish_document_type, run the same check with reason and audit).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION doc_apply_spec(uuid, jsonb) OWNER TO sham_definer;
    GRANT EXECUTE ON FUNCTION doc_apply_spec(uuid, jsonb) TO sham_definer;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION doc_apply_spec(uuid, jsonb) OWNER TO pmis_definer;
    GRANT EXECUTE ON FUNCTION doc_apply_spec(uuid, jsonb) TO pmis_definer;
  END IF;
  REVOKE ALL ON FUNCTION doc_apply_spec(uuid, jsonb) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN GRANT EXECUTE ON FUNCTION doc_apply_spec(uuid, jsonb) TO sham_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION doc_apply_spec(uuid, jsonb) TO pmis_app; END IF;
END $$;

-- 2b. Building the slot set of a logical record. p_true / p_false: conditional documents the API judged as holding / not holding (ADR 0009 section 7).
-- The version in Data Entry is the one slots are built for; a record that is not site-scoped (global) has no slots (the slots need a site and a region).
