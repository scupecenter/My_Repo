-- 8408_report_contact_allowed_reports: the closed list of reports that may go to company contacts (Report Center, contract 0.15.8408).
-- Mirror: apps/api/prisma/migrations/8408_report_contact_allowed_reports/migration.sql (kept identical). Needs 8405.
--
-- The setting reports.company_contacts gains one optional key `reports`: the report codes a System Admin allows to go to contacts. A key that is absent (or null) means every report may go,
-- so nothing changes until an admin saves a list. An empty list allows none. The list is checked again by the database when a send is made.
--   1. reports_company_contacts_json shows `reports` (null when not set).
--   2. admin_save_reports_company_contacts accepts and validates `reports` (up to 20 codes, each a lower-case report code, listed once); same System Admin, reason, step-up, If-Match and audit.
--   3. report_company_delivery_send refuses a report that is not on the list (validation_failed, path /report).
-- The three functions are patched in place with anchor checks (0361 pattern), never redefined. No table, grant, role or permission changes; owners and grants of the functions are unchanged.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.reports_company_contacts_json()'::regprocedure);
  IF position('''reports''' IN def) = 0 THEN
    IF (length(def) - length(replace(def, '''updated_at'', s.updated_at,', ''))) <> length('''updated_at'', s.updated_at,') THEN RAISE EXCEPTION 'reports_company_contacts_json: the updated_at anchor: anchor must appear exactly once (8405 first)'; END IF;
    EXECUTE replace(def, '''updated_at'', s.updated_at,', '''reports'', s.value -> ''reports'', ''updated_at'', s.updated_at,');
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_reports_company_contacts(jsonb,text,integer)'::regprocedure);
  IF position('''reports''' IN def) = 0 THEN
    IF (length(def) - length(replace(def, '''allow_executables'', ''max_attachment_kb'') THEN errs', ''))) <> length('''allow_executables'', ''max_attachment_kb'') THEN errs') THEN RAISE EXCEPTION 'admin_save_reports_company_contacts: the key list anchor: anchor must appear exactly once (8405 first)'; END IF;
    IF (length(def) - length(replace(def, '''max_attachment_kb'', coalesce(p_config -> ''max_attachment_kb'', cur -> ''max_attachment_kb''));', ''))) <> length('''max_attachment_kb'', coalesce(p_config -> ''max_attachment_kb'', cur -> ''max_attachment_kb''));') THEN RAISE EXCEPTION 'admin_save_reports_company_contacts: the config anchor: anchor must appear exactly once'; END IF;
    IF (length(def) - length(replace(def, '  IF jsonb_array_length(errs) > 0 THEN', ''))) <> length('  IF jsonb_array_length(errs) > 0 THEN') THEN RAISE EXCEPTION 'admin_save_reports_company_contacts: the error anchor: anchor must appear exactly once'; END IF;
    def := replace(def, '''allow_executables'', ''max_attachment_kb'') THEN errs', '''allow_executables'', ''max_attachment_kb'', ''reports'') THEN errs');
    def := replace(def, '''max_attachment_kb'', coalesce(p_config -> ''max_attachment_kb'', cur -> ''max_attachment_kb''));',
      '''max_attachment_kb'', coalesce(p_config -> ''max_attachment_kb'', cur -> ''max_attachment_kb''))
    || CASE WHEN p_config ? ''reports'' AND jsonb_typeof(p_config -> ''reports'') = ''null'' THEN ''{}''::jsonb
            WHEN p_config ? ''reports'' THEN jsonb_build_object(''reports'', p_config -> ''reports'')
            WHEN jsonb_typeof(cur -> ''reports'') = ''array'' THEN jsonb_build_object(''reports'', cur -> ''reports'')
            ELSE ''{}''::jsonb END;');
    def := replace(def, '  IF jsonb_array_length(errs) > 0 THEN',
'  IF cfg ? ''reports'' THEN
    IF jsonb_typeof(cfg -> ''reports'') <> ''array'' OR jsonb_array_length(cfg -> ''reports'') > 20 THEN errs := errs || public.reg_err_item(''/reports'', ''invalid'', ''A list of up to 20 report codes.'');
    ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(cfg -> ''reports'') e WHERE jsonb_typeof(e) <> ''string'' OR (e #>> ''{}'') !~ ''^[a-z][a-z0-9_]{1,40}$'') THEN errs := errs || public.reg_err_item(''/reports'', ''invalid'', ''Each report is a report code.'');
    ELSIF (SELECT count(DISTINCT t) FROM jsonb_array_elements_text(cfg -> ''reports'') t) <> jsonb_array_length(cfg -> ''reports'') THEN errs := errs || public.reg_err_item(''/reports'', ''duplicate'', ''A report is listed once.'');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.report_company_delivery_send(text,jsonb,jsonb,timestamptz,integer,uuid[],text)'::regprocedure);
  IF position('''reports''' IN def) = 0 THEN
    IF (length(def) - length(replace(def, 'prep := public.report_company_prepare(p_contacts);', ''))) <> length('prep := public.report_company_prepare(p_contacts);') THEN RAISE EXCEPTION 'report_company_delivery_send: the prepare anchor: anchor must appear exactly once (8404 first)'; END IF;
    EXECUTE replace(def, 'prep := public.report_company_prepare(p_contacts);',
'prep := public.report_company_prepare(p_contacts);
  IF jsonb_typeof(public.reports_company_contacts_json() -> ''reports'') = ''array'' AND NOT (public.reports_company_contacts_json() -> ''reports'') ? p_key THEN
    PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/report'', ''not_allowed'', ''This report may not be sent to contacts.'')));
  END IF;');
  END IF;
END $$;
