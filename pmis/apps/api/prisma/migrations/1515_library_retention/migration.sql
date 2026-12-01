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
        IF k2 NOT IN ('doc_type_id', 'years') THEN errs := errs || public.reg_err_item('/rows', 'unknown_key', format('Unknown key %s.', k2)); END IF;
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
    END LOOP;
    IF (SELECT count(*) FROM jsonb_array_elements(p_body -> 'rows') x) <> (SELECT count(DISTINCT x ->> 'doc_type_id') FROM jsonb_array_elements(p_body -> 'rows') x) THEN
      errs := errs || public.reg_err_item('/rows', 'duplicate', 'A document type is listed twice.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('doc_type_id', (x ->> 'doc_type_id')::uuid, 'years', (x ->> 'years')::integer) ORDER BY x ->> 'doc_type_id'), '[]'::jsonb)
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
