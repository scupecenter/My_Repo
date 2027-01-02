-- 202701021631_report_contacts_save_upsert (m166 lineage carry, additive): the settings editor of the company-contacts card writes the row
-- with the original m166 upsert (INSERT ... ON CONFLICT DO UPDATE, from 1113/1873 and 1114/1874) instead of a bare UPDATE, so the
-- save also heals a missing row. The validation body is 4121's unchanged (the extra keys, the closed catalogues, the 1871 If-Match
-- through settings_etag). The description text is the 1874 one, verbatim.
-- Mirror: db/sql/202701021631_report_contacts_save_upsert.sql (kept identical to prisma/migrations/202701021631_report_contacts_save_upsert/migration.sql).
SELECT set_config('app.region_ids', '*', true);

-- the full editor of the card: System Admin, step-up, a reason, If-Match against the version of report_contacts_json(), audited
CREATE OR REPLACE FUNCTION admin_save_report_contacts(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; before jsonb; after jsonb; cfg jsonb; ft jsonb := public.report_contact_file_types(); x text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'reports to contacts: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'reports.company_contacts';
  v := public.settings_etag('reports.company_contacts');
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'reports', 'text_enabled', 'attachments_enabled', 'allowed_types', 'allow_upload', 'allow_executables', 'max_attachment_kb') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  -- a key that is not sent keeps its current value
  cfg := jsonb_build_object('enabled', p_config -> 'enabled', 'reports', p_config -> 'reports',
    'text_enabled', coalesce(p_config -> 'text_enabled', to_jsonb(coalesce((cur ->> 'text_enabled')::boolean, true))),
    'attachments_enabled', coalesce(p_config -> 'attachments_enabled', to_jsonb(coalesce((cur ->> 'attachments_enabled')::boolean, false))),
    'allowed_types', coalesce(p_config -> 'allowed_types', coalesce(cur -> 'allowed_types', '["pdf"]'::jsonb)),
    'allow_upload', coalesce(p_config -> 'allow_upload', to_jsonb(coalesce((cur ->> 'allow_upload')::boolean, false))),
    'allow_executables', coalesce(p_config -> 'allow_executables', to_jsonb(coalesce((cur ->> 'allow_executables')::boolean, false))),
    'max_attachment_kb', coalesce(p_config -> 'max_attachment_kb', to_jsonb(coalesce((cur ->> 'max_attachment_kb')::int, 5120))));
  FOREACH kk IN ARRAY ARRAY['enabled', 'text_enabled', 'attachments_enabled', 'allow_upload', 'allow_executables'] LOOP
    IF jsonb_typeof(cfg -> kk) IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/' || kk, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF jsonb_typeof(cfg -> 'max_attachment_kb') IS DISTINCT FROM 'number' OR (cfg ->> 'max_attachment_kb') !~ '^[0-9]+$'
     OR (cfg ->> 'max_attachment_kb')::int NOT BETWEEN 100 AND 10240 THEN errs := errs || public.reg_err_item('/max_attachment_kb', 'invalid', 'A whole number of KB from 100 to 10240.'); END IF;
  IF jsonb_typeof(cfg -> 'allowed_types') IS DISTINCT FROM 'array' OR jsonb_array_length(cfg -> 'allowed_types') > 30 THEN errs := errs || public.reg_err_item('/allowed_types', 'invalid', 'A list of file types.');
  ELSE
    i := 0;
    FOR r IN SELECT * FROM jsonb_array_elements(cfg -> 'allowed_types') LOOP
      x := r #>> '{}';
      IF jsonb_typeof(r) <> 'string' OR NOT (ft ? x) THEN errs := errs || public.reg_err_item('/allowed_types/' || i, 'unknown_type', 'Not a file type of the catalogue.');
      ELSIF (ft -> x ->> 'group') = 'executable' AND (cfg ->> 'allow_executables') IS DISTINCT FROM 'true' THEN errs := errs || public.reg_err_item('/allowed_types/' || i, 'executable_refused', 'Executable types need the executables option.'); END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT t) FROM jsonb_array_elements_text(cfg -> 'allowed_types') t) <> jsonb_array_length(cfg -> 'allowed_types') THEN errs := errs || public.reg_err_item('/allowed_types', 'duplicate', 'A type is listed once.'); END IF;
  END IF;
  IF (cfg ->> 'enabled') = 'true' AND (cfg ->> 'text_enabled') = 'false' AND ((cfg ->> 'attachments_enabled') = 'false' OR jsonb_array_length(coalesce(cfg -> 'allowed_types', '[]'::jsonb)) = 0) THEN
    errs := errs || public.reg_err_item('/text_enabled', 'format_required', 'Switch on at least one form (text or a file) while sending is on.');
  END IF;
  IF jsonb_typeof(cfg -> 'reports') IS DISTINCT FROM 'array' OR jsonb_array_length(cfg -> 'reports') > 20 THEN errs := errs || public.reg_err_item('/reports', 'invalid', 'A list of report codes.');
  ELSE
    i := 0;
    FOR r IN SELECT * FROM jsonb_array_elements(cfg -> 'reports') LOOP
      IF jsonb_typeof(r) <> 'string' OR NOT (public.report_contact_catalogue() ? (r #>> '{}')) THEN errs := errs || public.reg_err_item('/reports/' || i, 'unknown_report', 'Not a report of the catalogue.'); END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT t) FROM jsonb_array_elements_text(cfg -> 'reports') t) <> jsonb_array_length(cfg -> 'reports') THEN errs := errs || public.reg_err_item('/reports', 'duplicate', 'A report is listed once.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.report_contacts_json() - 'catalogue' - 'file_types' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('reports.company_contacts', cfg,
          'Reports to company contacts: the switch (off by default), the reports that may be sent, the forms and the file options (see migrations 1873, 1874).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.report_contacts_json();
  PERFORM public.log_audit_write('report_contacts_update', 'setting', 'reports.company_contacts', before, after - 'catalogue' - 'file_types' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

DO $$
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', 'admin_save_report_contacts(jsonb,text,integer)');
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', 'admin_save_report_contacts(jsonb,text,integer)');
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', 'admin_save_report_contacts(jsonb,text,integer)');
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_report_contacts(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
