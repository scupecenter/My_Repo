-- 202701021421_report_contact_files: a file on the report mail to a company contact, the file options of Settings, and the mail kind that keeps the mail behind the Mail policy (Report Center, migration 8630).
-- Mirror: db/sql/202701021421_report_contact_files.sql (kept identical to prisma/migrations/202701021421_report_contact_files/migration.sql). Needs 8627 (the switch, report_delivery_contacts, report_company_prepare) and 8621.
--
-- 8627 sent a text notice. This step lets a System Admin allow a file on that mail, behind switches that are OFF by default: the form of the mail (text, a generated PDF of the report,
-- a file the sender uploads), the file types (a closed catalogue; executable types only with their own switch), the largest file, and whether an upload is allowed.
--   1. mail_attachments: one stored file per queued mail (no grant for the application role; written only by report_company_mail_result, read only by mail_attachment_of; deleted with its mail).
--   2. report_contact_file_types / report_contact_file_check: the closed catalogue and the check of the name, size, type and first bytes. The database checks again at attach time.
--   3. setting reports.company_contacts gains text_enabled, attachments_enabled, allowed_types, allow_upload, allow_executables, max_attachment_kb; reports_company_contacts_json shows them;
--      admin_save_reports_company_contacts keeps the gate of 8627 for the switch and the text form (admin edit of Settings, all regions, a reason, If-Match, audited) and asks for a System Admin
--      with step-up for any file option. admin_set_reports_company_contacts (8627) stays and keeps the file options when it flips the switch.
--   4. mail kind report_company_contact joins mail_kind_catalogue (patched in place). mail_policy_check treats the recipient of that kind as an outside address always, so the mail leaves
--      only when the Mail policy sets the kind to internal_external and the security lock block_public_sharing is off. No other kind changes.
--   5. report_company_may_send / report_company_require_sender: the right to send is the view and edit right of Contractors, or System Admin.
--   6. report_company_mail_result(delivery, contact, mail, file name, file, source): the status of one mail; with a file it stores the file of a queued mail after the same checks.
--      report_company_contact_options(company): the contacts a report may go to.

SELECT set_config('app.region_ids', '*', true);

-- 1. the stored file of a mail and the file catalogue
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
ALTER TABLE mail_attachments OWNER TO sham_definer;
GRANT SELECT, INSERT ON mail_attachments TO sham_definer;

CREATE OR REPLACE FUNCTION mail_attachment_of(p_outbox uuid) RETURNS TABLE (filename text, mime_type text, content bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.filename, a.mime_type, a.content FROM public.mail_attachments a WHERE a.outbox_id = p_outbox
$$;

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

-- 3. the file options live in the setting; the switch keeps working as before ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reports_company_contacts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.company_contacts';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'text_enabled', coalesce((s.value ->> 'text_enabled')::boolean, true), 'attachments_enabled', coalesce((s.value ->> 'attachments_enabled')::boolean, false),
    'allowed_types', coalesce(s.value -> 'allowed_types', '["pdf"]'::jsonb), 'allow_upload', coalesce((s.value ->> 'allow_upload')::boolean, false),
    'allow_executables', coalesce((s.value ->> 'allow_executables')::boolean, false), 'max_attachment_kb', coalesce((s.value ->> 'max_attachment_kb')::int, 5120),
    'file_types', (SELECT jsonb_object_agg(e.key, e.value ->> 'group') FROM jsonb_each(public.report_contact_file_types()) e),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('reports.company_contacts'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- 8627's switch function stays (same signature, same gate, same refusal when the value does not change) but now keeps the file options when it flips the switch.
CREATE OR REPLACE FUNCTION admin_set_reports_company_contacts(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; raw jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.company_contacts', '{"enabled": false}'::jsonb, 'Report Center (8627).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  cur := public.reports_company_contacts_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The switch is already ' || CASE WHEN p_enabled THEN 'ON' ELSE 'OFF' END || '.'));
  END IF;
  SELECT value INTO raw FROM public.settings WHERE key = 'reports.company_contacts';
  UPDATE public.settings SET value = coalesce(raw, '{}'::jsonb) || jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.company_contacts';
  res := public.reports_company_contacts_json();
  PERFORM public.log_audit_write('reports_company_contacts_update', 'setting', 'reports.company_contacts',
    jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION admin_save_reports_company_contacts(p_config jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; cfg jsonb; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; x text; ft jsonb := public.report_contact_file_types(); res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.company_contacts', '{"enabled": false}'::jsonb, 'Report Center (8627).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  cur := public.reports_company_contacts_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'text_enabled', 'attachments_enabled', 'allowed_types', 'allow_upload', 'allow_executables', 'max_attachment_kb') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  -- a key that is not sent keeps its current value
  cfg := jsonb_build_object('enabled', coalesce(p_config -> 'enabled', cur -> 'enabled'), 'text_enabled', coalesce(p_config -> 'text_enabled', cur -> 'text_enabled'),
    'attachments_enabled', coalesce(p_config -> 'attachments_enabled', cur -> 'attachments_enabled'), 'allowed_types', coalesce(p_config -> 'allowed_types', cur -> 'allowed_types'),
    'allow_upload', coalesce(p_config -> 'allow_upload', cur -> 'allow_upload'), 'allow_executables', coalesce(p_config -> 'allow_executables', cur -> 'allow_executables'),
    'max_attachment_kb', coalesce(p_config -> 'max_attachment_kb', cur -> 'max_attachment_kb'));
  -- the switch and the text form keep the gate of 8627; a change to any file option needs a System Admin with step-up
  IF (cfg - 'enabled' - 'text_enabled') IS DISTINCT FROM (cur - 'enabled' - 'text_enabled' - 'updated_at' - 'updated_by' - 'version' - 'can_edit' - 'file_types') THEN
    IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'reports to company contacts: the file options need a System Admin' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  END IF;
  FOREACH kk IN ARRAY ARRAY['enabled', 'text_enabled', 'attachments_enabled', 'allow_upload', 'allow_executables'] LOOP
    IF jsonb_typeof(cfg -> kk) IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/' || kk, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF jsonb_typeof(cfg -> 'max_attachment_kb') IS DISTINCT FROM 'number' OR (cfg ->> 'max_attachment_kb') !~ '^[0-9]+$'
     OR (cfg ->> 'max_attachment_kb')::int NOT BETWEEN 100 AND 10240 THEN errs := errs || public.reg_err_item('/max_attachment_kb', 'invalid', 'A whole number of KB from 100 to 10240.'); END IF;
  IF jsonb_typeof(cfg -> 'allowed_types') IS DISTINCT FROM 'array' OR jsonb_array_length(cfg -> 'allowed_types') > 30 THEN errs := errs || public.reg_err_item('/allowed_types', 'invalid', 'A list of file types.');
  ELSE
    FOR r IN SELECT * FROM jsonb_array_elements(cfg -> 'allowed_types') LOOP
      x := r #>> '{}';
      IF jsonb_typeof(r) <> 'string' OR NOT (ft ? x) THEN errs := errs || public.reg_err_item('/allowed_types/' || i, 'unknown_type', 'Not a file type of the catalogue.');
      ELSIF (ft -> x ->> 'group') = 'executable' AND (cfg ->> 'allow_executables') IS DISTINCT FROM 'true' THEN errs := errs || public.reg_err_item('/allowed_types/' || i, 'executable_refused', 'Executable types need the executables switch.');
      END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT t) FROM jsonb_array_elements_text(cfg -> 'allowed_types') t) <> jsonb_array_length(cfg -> 'allowed_types') THEN errs := errs || public.reg_err_item('/allowed_types', 'duplicate', 'A type is listed once.'); END IF;
  END IF;
  IF (cfg ->> 'enabled') = 'true' AND (cfg ->> 'text_enabled') = 'false' AND ((cfg ->> 'attachments_enabled') = 'false' OR jsonb_array_length(coalesce(cfg -> 'allowed_types', '[]'::jsonb)) = 0) THEN
    errs := errs || public.reg_err_item('/text_enabled', 'format_required', 'Switch on at least one form (text or a file) while sending is on.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  UPDATE public.settings SET value = cfg, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.company_contacts';
  res := public.reports_company_contacts_json();
  PERFORM public.log_audit_write('reports_company_contacts_update', 'setting', 'reports.company_contacts', cur - 'updated_at' - 'updated_by' - 'version' - 'can_edit' - 'file_types',
    res - 'updated_at' - 'updated_by' - 'version' - 'can_edit' - 'file_types', btrim(p_reason));
  RETURN res;
END $$;

-- 4. the mail kind -------------------------------------------------------------------------------------------------------------------------------------------------
-- ARC-03: mail kind as a catalogue row (mail_kind_catalogue reads cat_enum_item).
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'mail_kind_catalogue', 'report_company_contact',
       jsonb_build_object('kind', 'report_company_contact', 'recommended', false),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'mail_kind_catalogue' AND key <> '__shape'), 0) + 1,
       '202701021421_report_contact_files'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_policy_check(text,text,boolean)'::regprocedure);
  IF position('report_company_contact' IN def) = 0 THEN
    IF position(E'  IF ext THEN\n    IF mode' IN def) = 0 THEN RAISE EXCEPTION 'mail_policy_check: the external test was not found'; END IF;
    def := replace(def, E'  IF ext THEN\n    IF mode', E'  IF k = ''report_company_contact'' THEN ext := true; END IF;\n  IF ext THEN\n    IF mode');
    EXECUTE def;
  END IF;
END $$;

-- 5. who may send: the view and the edit right of Contractors, or a System Admin ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION report_company_may_send() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction") AND public.app_has_permission(public.app_actor(), 'contractors', 'edit'::"PermissionAction")))
$$;

CREATE OR REPLACE FUNCTION report_company_require_sender() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.report_company_may_send() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a company contact.'));
  END IF;
END $$;

-- 6. the result of one mail and its file -------------------------------------------------------------------------------------------------------------------------------
-- Answers the status of a mail made for a contact of the caller's own delivery ('queued', 'suppressed', ...). With a file it also stores the file, only for a queued mail, after the same
-- checks as the preview. p_source is 'generated' or 'upload'; an upload needs allow_upload. A suppressed mail keeps no copy of the file.
CREATE OR REPLACE FUNCTION report_company_mail_result(p_delivery uuid, p_contact uuid, p_mail uuid, p_filename text, p_file bytea, p_source text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb; bad text; mime text; st text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.report_company_require_sender();
  IF NOT EXISTS (SELECT 1 FROM public.report_delivery_contacts dc JOIN public.report_deliveries d ON d.id = dc.delivery_id
                 WHERE dc.delivery_id = p_delivery AND dc.contact_id = p_contact AND d.created_by = a) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such delivery to that contact.'));
  END IF;
  SELECT m.status::text INTO st FROM public.mail_outbox m WHERE m.id = p_mail AND m.kind = 'report_company_contact';
  st := coalesce(st, 'not_queued');
  IF p_file IS NULL OR st <> 'queued' THEN RETURN st; END IF;
  cfg := public.reports_company_contacts_json();
  IF coalesce(p_source, '') NOT IN ('generated', 'upload') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'invalid', 'Unknown file source.'))); END IF;
  IF p_source = 'upload' AND NOT coalesce((cfg ->> 'allow_upload')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', 'upload_off', 'Uploading a file is switched off in Settings.')));
  END IF;
  bad := public.report_contact_file_check(p_filename, p_file, cfg);
  IF bad IS NOT NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', bad, 'The file is not accepted by the Settings.'))); END IF;
  mime := public.report_contact_file_types() -> lower(substring(p_filename FROM '\.([A-Za-z0-9]{1,5})$')) ->> 'mime';
  INSERT INTO public.mail_attachments (outbox_id, filename, mime_type, size_bytes, sha256, content)
  VALUES (p_mail, p_filename, mime, octet_length(p_file), encode(sha256(p_file), 'hex'), p_file) ON CONFLICT (outbox_id) DO NOTHING;
  PERFORM public.log_audit_write('report_company_attach', 'report_delivery', p_delivery::text, NULL,
    jsonb_build_object('contact_id', p_contact, 'file_name', p_filename, 'size_bytes', octet_length(p_file), 'file_source', p_source, 'mail_id', p_mail), NULL);
  RETURN st;
END $$;

-- The contacts of a company that a report may go to (the picker): active, with an address. Needs the right; the switch is read by the service.
CREATE OR REPLACE FUNCTION report_company_contact_options(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.report_company_require_sender();
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party AND p.is_active) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'email', c.email, 'is_primary', c.is_primary) ORDER BY c.is_primary DESC, c.name, c.id)
    FROM public.company_contacts c WHERE c.party_id = p_party AND c.is_active AND coalesce(btrim(c.email), '') <> '' AND public.mail_address_ok(lower(btrim(c.email)))), '[]'::jsonb);
END $$;

GRANT SELECT ON public.mail_outbox, public.report_delivery_contacts, public.report_deliveries TO sham_definer;
-- data reset: KEEP (the one file stored with a queued report mail; follows mail_outbox), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''mail_attachments''' IN def) = 0 THEN
    IF position('''report_delivery_contacts''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the report_delivery_contacts anchor was not found (8627 first)'; END IF;
    EXECUTE replace(def, '''report_delivery_contacts''', '''report_delivery_contacts'', ''mail_attachments''');
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.mail_attachments TO sham_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_attachment_of(uuid)', 'report_contact_file_types()', 'report_contact_file_check(text,bytea,jsonb)', 'reports_company_contacts_json()',
    'admin_save_reports_company_contacts(jsonb,text,integer)', 'report_company_may_send()', 'report_company_require_sender()', 'report_company_mail_result(uuid,uuid,uuid,text,bytea,text)', 'report_company_contact_options(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_contact_file_types(), report_contact_file_check(text, bytea, jsonb), reports_company_contacts_json(), admin_save_reports_company_contacts(jsonb, text, integer),
      report_company_may_send(), report_company_require_sender(), report_company_mail_result(uuid, uuid, uuid, text, bytea, text), report_company_contact_options(uuid), mail_attachment_of(uuid) TO sham_app;
  END IF;
END $$;
