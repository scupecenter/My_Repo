-- 8409_report_contact_figures: an option to put the company's own score figures in the text of the notice to company contacts (Report Center, contract 0.15.8409).
-- Mirror: apps/api/prisma/migrations/8409_report_contact_figures/migration.sql (kept identical). Needs 8408.
--
-- The setting reports.company_contacts gains one optional key `figures_in_text` (true or false, default false: the notice holds no figures, as before). When it is on, a notice for the company
-- ranking report carries the score of that one company (total, band and the factor values), never the figures of another company. The service builds the text; the database only keeps the key.
--   1. reports_company_contacts_json shows `figures_in_text` (false when not set).
--   2. admin_save_reports_company_contacts accepts and validates `figures_in_text`; same System Admin, reason, step-up, If-Match and audit.
-- The two functions are patched in place with anchor checks (0361 pattern), never redefined. No table, grant, role or permission changes.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.reports_company_contacts_json()'::regprocedure);
  IF position('''figures_in_text''' IN def) = 0 THEN
    IF (length(def) - length(replace(def, '''max_attachment_kb'', coalesce((s.value ->> ''max_attachment_kb'')::int, 5120),', ''))) <> length('''max_attachment_kb'', coalesce((s.value ->> ''max_attachment_kb'')::int, 5120),') THEN RAISE EXCEPTION 'reports_company_contacts_json: the max_attachment_kb anchor: anchor must appear exactly once (8405 first)'; END IF;
    EXECUTE replace(def, '''max_attachment_kb'', coalesce((s.value ->> ''max_attachment_kb'')::int, 5120),', '''max_attachment_kb'', coalesce((s.value ->> ''max_attachment_kb'')::int, 5120), ''figures_in_text'', coalesce((s.value ->> ''figures_in_text'')::boolean, false),');
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_reports_company_contacts(jsonb,text,integer)'::regprocedure);
  IF position('''figures_in_text''' IN def) = 0 THEN
    IF (length(def) - length(replace(def, '''max_attachment_kb'', ''reports'') THEN errs', ''))) <> length('''max_attachment_kb'', ''reports'') THEN errs') THEN RAISE EXCEPTION 'admin_save_reports_company_contacts: the key list anchor: anchor must appear exactly once (8408 first)'; END IF;
    IF (length(def) - length(replace(def, 'cur -> ''max_attachment_kb''))' || E'\n' || '    || CASE WHEN p_config ? ''reports''', ''))) <> length('cur -> ''max_attachment_kb''))' || E'\n' || '    || CASE WHEN p_config ? ''reports''') THEN RAISE EXCEPTION 'admin_save_reports_company_contacts: the config anchor: anchor must appear exactly once'; END IF;
    IF (length(def) - length(replace(def, '''allow_upload'', ''allow_executables''] LOOP', ''))) <> length('''allow_upload'', ''allow_executables''] LOOP') THEN RAISE EXCEPTION 'admin_save_reports_company_contacts: the boolean list anchor: anchor must appear exactly once'; END IF;
    def := replace(def, '''max_attachment_kb'', ''reports'') THEN errs', '''max_attachment_kb'', ''reports'', ''figures_in_text'') THEN errs');
    def := replace(def, 'cur -> ''max_attachment_kb''))' || E'\n' || '    || CASE WHEN p_config ? ''reports''',
      'cur -> ''max_attachment_kb''), ''figures_in_text'', coalesce(p_config -> ''figures_in_text'', cur -> ''figures_in_text''))' || E'\n' || '    || CASE WHEN p_config ? ''reports''');
    def := replace(def, '''allow_upload'', ''allow_executables''] LOOP', '''allow_upload'', ''allow_executables'', ''figures_in_text''] LOOP');
    EXECUTE def;
  END IF;
END $$;
