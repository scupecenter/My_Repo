-- 1114 (contract 0.15.1114, m166 part 2): a PDF attachment for a report mailed to a company contact, and the Settings options that govern it.
--   1. mail_attachments: one stored file per queued mail (PDF only, hard cap 10 MB). The table has no grant for the application role: it is written only by the
--      report_contact_send function below and read only by mail_attachment_of(), the worker's read. It is deleted with its mail (purge, cascade).
--   2. The setting reports.company_contacts gains text_enabled (default true), pdf_enabled (default false) and max_attachment_kb (default 5120, 100 to 10240).
--   3. report_contact_send gets a second form with the file. The old form keeps working and sends text only.
-- No existing role, row-level rule or grant changes. Nothing else in the mail door changes: mail_claim, mail_mark and the Mail policy are untouched.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS mail_attachments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id   uuid NOT NULL UNIQUE REFERENCES mail_outbox (id) ON DELETE CASCADE,
  filename    text NOT NULL CHECK (filename ~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.pdf$'),
  mime_type   text NOT NULL CHECK (mime_type = 'application/pdf'),
  size_bytes  integer NOT NULL CHECK (size_bytes BETWEEN 5 AND 10485760),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content     bytea NOT NULL CHECK (octet_length(content) = size_bytes AND substring(content FROM 1 FOR 5) = '\x255044462d'::bytea),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE mail_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mail_attachments FROM PUBLIC;
ALTER TABLE mail_attachments OWNER TO pmis_definer;
GRANT SELECT, INSERT ON mail_attachments TO pmis_definer;

CREATE OR REPLACE FUNCTION mail_attachment_of(p_outbox uuid) RETURNS TABLE (filename text, mime_type text, content bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.filename, a.mime_type, a.content FROM public.mail_attachments a WHERE a.outbox_id = p_outbox
$$;

CREATE OR REPLACE FUNCTION report_contacts_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'reports', coalesce(s.value -> 'reports', '[]'::jsonb),
    'text_enabled', coalesce((s.value ->> 'text_enabled')::boolean, true), 'pdf_enabled', coalesce((s.value ->> 'pdf_enabled')::boolean, false),
    'max_attachment_kb', coalesce((s.value ->> 'max_attachment_kb')::int, 5120),
    'catalogue', public.report_contact_catalogue(), 'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'reports.company_contacts'
$$;

CREATE OR REPLACE FUNCTION admin_save_report_contacts(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; before jsonb; after jsonb; cfg jsonb;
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
    IF kk NOT IN ('enabled', 'reports', 'text_enabled', 'pdf_enabled', 'max_attachment_kb') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  -- a key that is not sent keeps its current value
  cfg := jsonb_build_object('enabled', p_config -> 'enabled', 'reports', p_config -> 'reports',
    'text_enabled', coalesce(p_config -> 'text_enabled', to_jsonb(coalesce((cur ->> 'text_enabled')::boolean, true))),
    'pdf_enabled', coalesce(p_config -> 'pdf_enabled', to_jsonb(coalesce((cur ->> 'pdf_enabled')::boolean, false))),
    'max_attachment_kb', coalesce(p_config -> 'max_attachment_kb', to_jsonb(coalesce((cur ->> 'max_attachment_kb')::int, 5120))));
  IF jsonb_typeof(cfg -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(cfg -> 'text_enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/text_enabled', 'invalid', 'true or false.'); END IF;
  IF jsonb_typeof(cfg -> 'pdf_enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/pdf_enabled', 'invalid', 'true or false.'); END IF;
  IF jsonb_typeof(cfg -> 'max_attachment_kb') IS DISTINCT FROM 'number' OR (cfg ->> 'max_attachment_kb') !~ '^[0-9]+$'
     OR (cfg ->> 'max_attachment_kb')::int NOT BETWEEN 100 AND 10240 THEN errs := errs || public.reg_err_item('/max_attachment_kb', 'invalid', 'A whole number of KB from 100 to 10240.'); END IF;
  IF jsonb_typeof(cfg -> 'text_enabled') = 'boolean' AND jsonb_typeof(cfg -> 'pdf_enabled') = 'boolean' AND jsonb_typeof(cfg -> 'enabled') = 'boolean'
     AND (cfg ->> 'enabled')::boolean AND NOT (cfg ->> 'text_enabled')::boolean AND NOT (cfg ->> 'pdf_enabled')::boolean THEN
    errs := errs || public.reg_err_item('/text_enabled', 'format_required', 'Switch on at least one form (text or PDF) while sending is on.');
  END IF;
  IF jsonb_typeof(cfg -> 'reports') IS DISTINCT FROM 'array' OR jsonb_array_length(cfg -> 'reports') > 20 THEN errs := errs || public.reg_err_item('/reports', 'invalid', 'A list of report codes.');
  ELSE
    FOR r IN SELECT * FROM jsonb_array_elements(cfg -> 'reports') LOOP
      IF jsonb_typeof(r) <> 'string' OR NOT (public.report_contact_catalogue() ? (r #>> '{}')) THEN errs := errs || public.reg_err_item('/reports/' || i, 'unknown_report', 'Not a report of the catalogue.'); END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(cfg -> 'reports') x) <> jsonb_array_length(cfg -> 'reports') THEN errs := errs || public.reg_err_item('/reports', 'duplicate', 'A report is listed once.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.report_contacts_json() - 'catalogue' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('reports.company_contacts', cfg || jsonb_build_object('version', v + 1),
          'Reports to company contacts: the switch (off by default), the reports that may be sent and the forms (see migrations 1113, 1114).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.report_contacts_json();
  PERFORM public.log_audit_write('report_contacts_update', 'setting', 'reports.company_contacts', before, after - 'catalogue' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- the one door, with an optional PDF. p_pdf NULL sends the text form; a file sends the PDF form (the body is then the cover note).
CREATE OR REPLACE FUNCTION report_contact_send(p_party uuid, p_contact_ids uuid[], p_report text, p_subject text, p_body text, p_filename text, p_pdf bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; ids uuid[]; c public.company_contacts%ROWTYPE; addr text; pol text; mid uuid; st text; out jsonb := '[]'::jsonb; n int := 0; fmt text; maxkb int;
BEGIN
  IF NOT public.report_contact_may_send() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a contact.')); END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'reports.company_contacts';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Sending reports to company contacts is switched off.')); END IF;
  IF p_report IS NULL OR NOT (coalesce(cfg -> 'reports', '[]'::jsonb) ? p_report) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report', 'not_allowed', 'This report may not be sent to contacts.')));
  END IF;
  fmt := CASE WHEN p_pdf IS NULL THEN 'text' ELSE 'pdf' END;
  maxkb := coalesce((cfg ->> 'max_attachment_kb')::int, 5120);
  IF fmt = 'text' AND NOT coalesce((cfg ->> 'text_enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'format_off', 'The text form is switched off in Settings.')));
  END IF;
  IF fmt = 'pdf' THEN
    IF NOT coalesce((cfg ->> 'pdf_enabled')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'format_off', 'The PDF form is switched off in Settings.')));
    END IF;
    IF octet_length(p_pdf) > maxkb * 1024 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'attachment_too_large', 'The PDF is larger than the limit in Settings.')));
    END IF;
    IF octet_length(p_pdf) < 5 OR substring(p_pdf FROM 1 FOR 5) <> '\x255044462d'::bytea OR p_filename IS NULL OR p_filename !~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.pdf$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'not_a_pdf', 'The attachment is not a PDF file.')));
    END IF;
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
    IF fmt = 'pdf' AND st = 'queued' THEN
      INSERT INTO public.mail_attachments (outbox_id, filename, mime_type, size_bytes, sha256, content)
      VALUES (mid, p_filename, 'application/pdf', octet_length(p_pdf), encode(sha256(p_pdf), 'hex'), p_pdf);
    END IF;
    out := out || jsonb_build_array(jsonb_build_object('contact_id', c.id, 'name', c.name, 'email', addr, 'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END));
    PERFORM public.log_audit_write('report_company_contact_send', 'company', p_party::text, NULL,
      jsonb_build_object('contact_id', c.id, 'report', p_report, 'format', fmt, 'size_bytes', CASE WHEN fmt = 'pdf' THEN octet_length(p_pdf) ELSE NULL END,
        'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END, 'mail_id', mid),
      'report sent to a company contact');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('sent', n, 'results', out);
END $$;

-- the old form is the text form of the new one
CREATE OR REPLACE FUNCTION report_contact_send(p_party uuid, p_contact_ids uuid[], p_report text, p_subject text, p_body text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.report_contact_send(p_party, p_contact_ids, p_report, p_subject, p_body, NULL::text, NULL::bytea)
$$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_attachment_of(uuid)', 'report_contacts_json()', 'admin_save_report_contacts(jsonb,text,integer)', 'report_contact_send(uuid,uuid[],text,text,text)', 'report_contact_send(uuid,uuid[],text,text,text,text,bytea)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mail_attachment_of(uuid), report_contact_send(uuid, uuid[], text, text, text, text, bytea) TO pmis_app;
  END IF;
END $$;
