-- 1874 (contract 0.15.1874, m166 part 2): a file attached to a report mailed to a company contact, and the Settings options that govern it.
--   1. mail_attachments: one stored file per queued mail. The table has no grant for the application role: it is written only by report_contact_send below and read
--      only by mail_attachment_of(), the worker's read. It is deleted with its mail (purge, cascade). Hard cap 10 MB.
--   2. The setting reports.company_contacts gains text_enabled (default true), attachments_enabled (default false), allowed_types (default pdf), allow_upload (default false: the
--      sender may add a file of their own), allow_executables (default false) and max_attachment_kb (default 5120, 100 to 10240). The file types come from a closed catalogue
--      (report_contact_file_types()); executable types are in it, marked as such, and can be listed only while allow_executables is on. The name and the first bytes of a file
--      must match its type; a name with an executable extension anywhere in it is refused unless allow_executables is on.
--   3. report_contact_send gets a second form with the file. The old form keeps working and sends text only.
-- No existing role, row-level rule or grant changes. Nothing else in the mail door changes: mail_claim, mail_mark and the Mail policy are untouched.
SELECT set_config('app.region_ids', '*', true);

-- Restored from migration 4902 (originally 1873, renumbered in 8e6973fb94 after the
-- 1873 number collision with 1873_report_tables_least_privilege; 1872 is also taken
-- on main by 1872_report_public_share, so no separate pre-1874 folder is free).
-- Prisma applies migration folders in name order, so 1874 runs before 4902: these
-- two LANGUAGE-sql functions must already exist when report_contacts_json() below is
-- created (it calls report_contact_catalogue()), and report_contact_may_send() is
-- needed at runtime by report_contact_send(). Definitions are verbatim from 4902.
-- When #2799 merges, its 4121 redefines these functions (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION report_contact_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$ SELECT '["company_score"]'::jsonb $$;

-- who may send: the view and the edit right of Contractors, or a System Admin
CREATE OR REPLACE FUNCTION report_contact_may_send() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction") AND public.app_has_permission(public.app_actor(), 'contractors', 'edit'::"PermissionAction")))
$$;

CREATE TABLE IF NOT EXISTS mail_attachments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id   uuid NOT NULL UNIQUE REFERENCES mail_outbox (id) ON DELETE CASCADE,
  filename    text NOT NULL CHECK (filename ~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.[A-Za-z0-9]{1,5}$'),
  mime_type   text NOT NULL CHECK (mime_type ~ '^[a-z]+/[a-z0-9.+-]+$'),
  size_bytes  integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content     bytea NOT NULL CHECK (octet_length(content) = size_bytes),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE mail_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mail_attachments FROM PUBLIC;
ALTER TABLE mail_attachments OWNER TO pmis_definer;
GRANT SELECT, INSERT ON mail_attachments TO pmis_definer;

CREATE OR REPLACE FUNCTION mail_attachment_of(p_outbox uuid) RETURNS TABLE (filename text, mime_type text, content bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN QUERY SELECT a.filename, a.mime_type, a.content FROM public.mail_attachments a WHERE a.outbox_id = p_outbox;
END $$;

-- the closed catalogue of file types: extension -> mime type and group
CREATE OR REPLACE FUNCTION report_contact_file_types() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT '{
    "pdf":  {"mime": "application/pdf", "group": "document"},
    "doc":  {"mime": "application/msword", "group": "document"},
    "docx": {"mime": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "group": "document"},
    "xls":  {"mime": "application/vnd.ms-excel", "group": "document"},
    "xlsx": {"mime": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "group": "document"},
    "ppt":  {"mime": "application/vnd.ms-powerpoint", "group": "document"},
    "pptx": {"mime": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "group": "document"},
    "csv":  {"mime": "text/csv", "group": "document"},
    "txt":  {"mime": "text/plain", "group": "document"},
    "png":  {"mime": "image/png", "group": "image"},
    "jpg":  {"mime": "image/jpeg", "group": "image"},
    "zip":  {"mime": "application/zip", "group": "archive"},
    "exe":  {"mime": "application/octet-stream", "group": "executable"},
    "msi":  {"mime": "application/octet-stream", "group": "executable"},
    "bat":  {"mime": "application/octet-stream", "group": "executable"},
    "cmd":  {"mime": "application/octet-stream", "group": "executable"},
    "sh":   {"mime": "application/octet-stream", "group": "executable"},
    "jar":  {"mime": "application/octet-stream", "group": "executable"},
    "js":   {"mime": "application/octet-stream", "group": "executable"},
    "ps1":  {"mime": "application/octet-stream", "group": "executable"}
  }'::jsonb
$$;

-- NULL when the file is acceptable, else the reason code: the switch, the name, the size, the type list, executables, the first bytes.
CREATE OR REPLACE FUNCTION report_contact_file_check(p_name text, p_content bytea, p_cfg jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE ext text; t jsonb; head bytea; maxkb int := coalesce((p_cfg ->> 'max_attachment_kb')::int, 5120); allow_x boolean := coalesce((p_cfg ->> 'allow_executables')::boolean, false); part text;
BEGIN
  IF NOT coalesce((p_cfg ->> 'attachments_enabled')::boolean, false) THEN RETURN 'attachments_off'; END IF;
  IF p_name IS NULL OR p_name !~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.[A-Za-z0-9]{1,5}$' THEN RETURN 'bad_file_name'; END IF;
  IF p_content IS NULL OR octet_length(p_content) < 1 THEN RETURN 'empty_file'; END IF;
  IF octet_length(p_content) > maxkb * 1024 THEN RETURN 'attachment_too_large'; END IF;
  ext := lower(substring(p_name FROM '\.([A-Za-z0-9]{1,5})$'));
  t := public.report_contact_file_types() -> ext;
  IF t IS NULL OR NOT (coalesce(p_cfg -> 'allowed_types', '["pdf"]'::jsonb) ? ext) THEN RETURN 'type_not_allowed'; END IF;
  IF NOT allow_x THEN
    FOREACH part IN ARRAY string_to_array(lower(p_name), '.') LOOP
      IF (public.report_contact_file_types() -> part ->> 'group') = 'executable' THEN RETURN 'executable_refused'; END IF;
    END LOOP;
  END IF;
  head := substring(p_content FROM 1 FOR 8);
  IF ext = 'pdf' AND substring(head FROM 1 FOR 5) <> '\x255044462d'::bytea THEN RETURN 'content_mismatch'; END IF;
  IF ext IN ('docx', 'xlsx', 'pptx', 'zip') AND substring(head FROM 1 FOR 4) <> '\x504b0304'::bytea THEN RETURN 'content_mismatch'; END IF;
  IF ext IN ('doc', 'xls', 'ppt') AND head <> '\xd0cf11e0a1b11ae1'::bytea THEN RETURN 'content_mismatch'; END IF;
  IF ext = 'png' AND head <> '\x89504e470d0a1a0a'::bytea THEN RETURN 'content_mismatch'; END IF;
  IF ext = 'jpg' AND substring(head FROM 1 FOR 3) <> '\xffd8ff'::bytea THEN RETURN 'content_mismatch'; END IF;
  IF ext IN ('csv', 'txt') AND position('\x00'::bytea IN substring(p_content FROM 1 FOR 8192)) > 0 THEN RETURN 'content_mismatch'; END IF;
  IF ext IN ('exe', 'msi') AND substring(head FROM 1 FOR 2) NOT IN ('\x4d5a'::bytea, '\xd0cf'::bytea) THEN RETURN 'content_mismatch'; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION report_contacts_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'reports', coalesce(s.value -> 'reports', '[]'::jsonb),
    'text_enabled', coalesce((s.value ->> 'text_enabled')::boolean, true), 'attachments_enabled', coalesce((s.value ->> 'attachments_enabled')::boolean, false),
    'allowed_types', coalesce(s.value -> 'allowed_types', '["pdf"]'::jsonb), 'allow_upload', coalesce((s.value ->> 'allow_upload')::boolean, false),
    'allow_executables', coalesce((s.value ->> 'allow_executables')::boolean, false), 'max_attachment_kb', coalesce((s.value ->> 'max_attachment_kb')::int, 5120),
    'catalogue', public.report_contact_catalogue(), 'file_types', (SELECT jsonb_object_agg(e.key, e.value ->> 'group') FROM jsonb_each(public.report_contact_file_types()) e),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'reports.company_contacts'
$$;

CREATE OR REPLACE FUNCTION admin_save_report_contacts(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; before jsonb; after jsonb; cfg jsonb; ft jsonb := public.report_contact_file_types(); x text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'reports to contacts: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'reports.company_contacts';
  v := coalesce((cur ->> 'version')::int, 0);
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
  VALUES ('reports.company_contacts', cfg || jsonb_build_object('version', v + 1),
          'Reports to company contacts: the switch (off by default), the reports that may be sent, the forms and the file options (see migrations 1873, 1874).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.report_contacts_json();
  PERFORM public.log_audit_write('report_contacts_update', 'setting', 'reports.company_contacts', before, after - 'catalogue' - 'file_types' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- the one door, with an optional file. p_file NULL sends the text form; a file (generated or the sender's own) is checked against the Settings and attached.
-- p_source says where the file came from ('generated' or 'upload'): an upload needs the allow_upload option.
CREATE OR REPLACE FUNCTION report_contact_send(p_party uuid, p_contact_ids uuid[], p_report text, p_subject text, p_body text, p_filename text, p_file bytea, p_source text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; ids uuid[]; c public.company_contacts%ROWTYPE; addr text; pol text; mid uuid; st text; out jsonb := '[]'::jsonb; n int := 0; fmt text; bad text; mime text;
BEGIN
  IF NOT public.report_contact_may_send() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a contact.')); END IF;
  cfg := public.report_contacts_json();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Sending reports to company contacts is switched off.')); END IF;
  IF p_report IS NULL OR NOT (coalesce(cfg -> 'reports', '[]'::jsonb) ? p_report) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report', 'not_allowed', 'This report may not be sent to contacts.')));
  END IF;
  fmt := CASE WHEN p_file IS NULL THEN 'text' ELSE 'file' END;
  IF fmt = 'text' AND NOT coalesce((cfg ->> 'text_enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'format_off', 'The text form is switched off in Settings.')));
  END IF;
  IF fmt = 'file' THEN
    IF coalesce(p_source, '') NOT IN ('generated', 'upload') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'invalid', 'Unknown file source.'))); END IF;
    IF p_source = 'upload' AND NOT coalesce((cfg ->> 'allow_upload')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', 'upload_off', 'Uploading a file is switched off in Settings.')));
    END IF;
    bad := public.report_contact_file_check(p_filename, p_file, cfg);
    IF bad IS NOT NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', bad, 'The file is not accepted by the Settings.'))); END IF;
    mime := public.report_contact_file_types() -> lower(substring(p_filename FROM '\.([A-Za-z0-9]{1,5})$')) ->> 'mime';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  SELECT array_agg(DISTINCT x) INTO ids FROM unnest(coalesce(p_contact_ids, ARRAY[]::uuid[])) x;
  IF ids IS NULL OR cardinality(ids) < 1 OR cardinality(ids) > 10 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Choose 1 to 10 contacts.')));
  END IF;
  IF (SELECT count(*) FROM public.company_contacts k WHERE k.id = ANY (ids) AND k.party_id = p_party AND k.is_active
        AND coalesce(btrim(k.email), '') <> '' AND public.mail_address_ok(lower(btrim(k.email)))) <> cardinality(ids) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'contact_not_allowed', 'Each contact must be an active contact of this company with an email.')));
  END IF;
  FOR c IN SELECT * FROM public.company_contacts k WHERE k.id = ANY (ids) ORDER BY k.id LOOP
    addr := lower(btrim(c.email));
    pol := public.mail_policy_check('report_company_contact', addr, false);
    mid := public.mail_send_to_address('report_company_contact', addr, p_subject, p_body, NULL, false);
    SELECT m.status INTO st FROM public.mail_outbox m WHERE m.id = mid;
    st := coalesce(st, 'not_queued');
    -- the file is stored only for a mail that is really queued; a suppressed mail keeps no copy
    IF fmt = 'file' AND st = 'queued' THEN
      INSERT INTO public.mail_attachments (outbox_id, filename, mime_type, size_bytes, sha256, content)
      VALUES (mid, p_filename, mime, octet_length(p_file), encode(sha256(p_file), 'hex'), p_file);
    END IF;
    out := out || jsonb_build_array(jsonb_build_object('contact_id', c.id, 'name', c.name, 'email', addr, 'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END));
    PERFORM public.log_audit_write('report_company_contact_send', 'company', p_party::text, NULL,
      jsonb_build_object('contact_id', c.id, 'report', p_report, 'format', fmt, 'file_source', CASE WHEN fmt = 'file' THEN p_source ELSE NULL END, 'file_name', CASE WHEN fmt = 'file' THEN p_filename ELSE NULL END,
        'size_bytes', CASE WHEN fmt = 'file' THEN octet_length(p_file) ELSE NULL END,
        'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END, 'mail_id', mid),
      'report sent to a company contact');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('sent', n, 'results', out);
END $$;

-- the old form is the text form of the new one
CREATE OR REPLACE FUNCTION report_contact_send(p_party uuid, p_contact_ids uuid[], p_report text, p_subject text, p_body text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.report_contact_send(p_party, p_contact_ids, p_report, p_subject, p_body, NULL::text, NULL::bytea, NULL::text)
$$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_attachment_of(uuid)', 'report_contact_file_types()', 'report_contact_file_check(text,bytea,jsonb)', 'report_contacts_json()', 'admin_save_report_contacts(jsonb,text,integer)',
                           'report_contact_send(uuid,uuid[],text,text,text)', 'report_contact_send(uuid,uuid[],text,text,text,text,bytea,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mail_attachment_of(uuid), report_contact_file_types(), report_contact_file_check(text, bytea, jsonb), report_contact_send(uuid, uuid[], text, text, text, text, bytea, text) TO pmis_app;
  END IF;
END $$;
