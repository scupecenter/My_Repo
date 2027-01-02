-- 202701021632_report_contacts_body_figures (m166 follow-up, additive): the score figures of a report stay out of the mail body
-- unless a System Admin switches `figures_in_body` on (off by default): with it off the text form is a notice without
-- figures, like the notice of a file send. The setting `reports.company_contacts` gains the key; the read
-- (report_contacts_json) and the editor (admin_save_report_contacts, the 4124 upsert form) carry it.
-- Mirror: db/sql/202701021632_report_contacts_body_figures.sql (kept identical to prisma/migrations/202701021632_report_contacts_body_figures/migration.sql).
SELECT set_config('app.region_ids', '*', true);

-- the full setting read for the contacts card: 4121's keys plus figures_in_body (off by default)
CREATE OR REPLACE FUNCTION report_contacts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'report_contacts_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'reports', coalesce(s.value -> 'reports', '[]'::jsonb),
    'text_enabled', coalesce((s.value ->> 'text_enabled')::boolean, true), 'attachments_enabled', coalesce((s.value ->> 'attachments_enabled')::boolean, false),
    'allowed_types', coalesce(s.value -> 'allowed_types', '["pdf"]'::jsonb), 'allow_upload', coalesce((s.value ->> 'allow_upload')::boolean, false),
    'allow_executables', coalesce((s.value ->> 'allow_executables')::boolean, false), 'max_attachment_kb', coalesce((s.value ->> 'max_attachment_kb')::int, 5120),
    'figures_in_body', coalesce((s.value ->> 'figures_in_body')::boolean, false),
    'catalogue', public.report_contact_catalogue(), 'file_types', (SELECT jsonb_object_agg(e.key, e.value ->> 'group') FROM jsonb_each(public.report_contact_file_types()) e),
    'version', public.settings_etag('reports.company_contacts'), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'reports.company_contacts'
  );
END $$;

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
    IF kk NOT IN ('enabled', 'reports', 'text_enabled', 'attachments_enabled', 'allowed_types', 'allow_upload', 'allow_executables', 'max_attachment_kb', 'figures_in_body') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  -- a key that is not sent keeps its current value
  cfg := jsonb_build_object('enabled', p_config -> 'enabled', 'reports', p_config -> 'reports',
    'text_enabled', coalesce(p_config -> 'text_enabled', to_jsonb(coalesce((cur ->> 'text_enabled')::boolean, true))),
    'attachments_enabled', coalesce(p_config -> 'attachments_enabled', to_jsonb(coalesce((cur ->> 'attachments_enabled')::boolean, false))),
    'allowed_types', coalesce(p_config -> 'allowed_types', coalesce(cur -> 'allowed_types', '["pdf"]'::jsonb)),
    'allow_upload', coalesce(p_config -> 'allow_upload', to_jsonb(coalesce((cur ->> 'allow_upload')::boolean, false))),
    'allow_executables', coalesce(p_config -> 'allow_executables', to_jsonb(coalesce((cur ->> 'allow_executables')::boolean, false))),
    'max_attachment_kb', coalesce(p_config -> 'max_attachment_kb', to_jsonb(coalesce((cur ->> 'max_attachment_kb')::int, 5120))),
    'figures_in_body', coalesce(p_config -> 'figures_in_body', to_jsonb(coalesce((cur ->> 'figures_in_body')::boolean, false))));
  FOREACH kk IN ARRAY ARRAY['enabled', 'text_enabled', 'attachments_enabled', 'allow_upload', 'allow_executables', 'figures_in_body'] LOOP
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
  EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', 'report_contacts_json()');
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', 'report_contacts_json()');
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', 'report_contacts_json()');
  EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', 'admin_save_report_contacts(jsonb,text,integer)');
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', 'admin_save_report_contacts(jsonb,text,integer)');
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', 'admin_save_report_contacts(jsonb,text,integer)');
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_contacts_json() TO sham_app;
    GRANT EXECUTE ON FUNCTION admin_save_report_contacts(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
