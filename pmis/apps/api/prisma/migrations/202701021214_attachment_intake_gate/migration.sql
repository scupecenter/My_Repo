-- 202701021214_attachment_intake_gate (file protection item 10, 2026-12-16): one gate for every external attachment.
-- Mirror: db/sql/202701021214_attachment_intake_gate.sql (kept identical).
-- Setting intake.attachments = {mail|jira|erp|calendar|esign|other: {enabled, max_mb, formats}}.
-- Defaults: every source on, 25 MB, document formats; e-signature PDF only. The gate
-- (documents/attachment-intake.ts) enforces the policy, magic bytes and the format allowlist, then
-- stores through ProtectedStorage.put (the ClamAV scan point). No table: the setting row only.

CREATE OR REPLACE FUNCTION attachment_intake_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
  doc text := '["pdf","jpg","png","webp","heic","xlsx","docx","pptx","txt","eml","msg"]';
  d jsonb := jsonb_build_object(
    'mail',     jsonb_build_object('enabled', true, 'max_mb', 25, 'formats', doc::jsonb),
    'jira',     jsonb_build_object('enabled', true, 'max_mb', 25, 'formats', doc::jsonb),
    'erp',      jsonb_build_object('enabled', true, 'max_mb', 25, 'formats', doc::jsonb),
    'calendar', jsonb_build_object('enabled', true, 'max_mb', 25, 'formats', doc::jsonb),
    'esign',    jsonb_build_object('enabled', true, 'max_mb', 25, 'formats', '["pdf"]'::jsonb),
    'other',    jsonb_build_object('enabled', true, 'max_mb', 25, 'formats', doc::jsonb));
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'intake.attachments';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_attachment_intake(p_policies jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; src text; pol jsonb; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('intake.attachments', '{}'::jsonb, 'File protection item 10: per-source attachment policy (enabled, size limit, format allowlist) for mail, Jira, ERP, calendar, e-signature and other external attachments.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'intake.attachments' FOR UPDATE;
  cur := public.attachment_intake_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_policies IS NULL OR jsonb_typeof(p_policies) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOREACH src IN ARRAY ARRAY['mail', 'jira', 'erp', 'calendar', 'esign', 'other'] LOOP
      pol := p_policies -> src;
      IF pol IS NULL OR jsonb_typeof(pol) <> 'object' THEN
        errs := errs || public.reg_err_item('/' || src, 'invalid', 'A policy object.');
      ELSIF jsonb_typeof(pol -> 'enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/' || src || '/enabled', 'invalid', 'true or false.');
      ELSIF jsonb_typeof(pol -> 'max_mb') IS DISTINCT FROM 'number' OR (pol ->> 'max_mb') !~ '^[0-9]+$'
            OR (pol ->> 'max_mb')::int NOT BETWEEN 1 AND 200 THEN
        errs := errs || public.reg_err_item('/' || src || '/max_mb', 'invalid', '1 to 200.');
      ELSIF jsonb_typeof(pol -> 'formats') IS DISTINCT FROM 'array'
            OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(pol -> 'formats') f WHERE f !~ '^[a-z0-9]{1,10}$') THEN
        errs := errs || public.reg_err_item('/' || src || '/formats', 'invalid', 'Extension names like pdf, jpg.');
      ELSE
        clean := clean || jsonb_build_object(src, jsonb_build_object(
          'enabled', (pol -> 'enabled')::boolean, 'max_mb', (pol ->> 'max_mb')::int, 'formats', pol -> 'formats'));
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'intake.attachments';
  after := public.attachment_intake_json();
  PERFORM public.log_audit_write('attachment_intake_update', 'setting', 'intake.attachments', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['attachment_intake_json()', 'admin_save_attachment_intake(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
