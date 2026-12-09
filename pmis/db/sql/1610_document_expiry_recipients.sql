-- 1610_document_expiry_recipients (ENG-1 on the REN-1 recipient rule). The document expiry notice uses reminder_recipients_checked (migration 1450, the one recipient rule of the expiry radar)
-- for register slots: a person is told only if they already have access to the record (active, not break-glass, in scope); `matrix` = the Matrix holders (the behaviour of 1590 and the default),
-- `responsible` = the person who uploaded the current file (else the Matrix holders), `both`; else the System Admins. Task slots still tell the current holder of the task.
-- The setting expiry.documents gains the optional key `recipients` (matrix, responsible, both; default matrix). Notices only; no right is created.
-- Needs 1450 (reminder_recipients_checked). No new table, column, grant or permission. Idempotent (CREATE OR REPLACE).
-- Mirror: db/sql/1610_document_expiry_recipients.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION doc_expiry_recipients(p_slot uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; who uuid[] := ARRAY[]::uuid[]; v_rule text; v_creator uuid;
BEGIN
  SELECT ds.task_id, ds.register_key, ds.region_id INTO s FROM public.document_slots ds WHERE ds.id = p_slot;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT CASE WHEN value ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN value ->> 'recipients' ELSE 'matrix' END INTO v_rule FROM public.settings WHERE key = 'expiry.documents';
  v_rule := coalesce(v_rule, 'matrix');
  IF s.register_key IS NOT NULL THEN
    -- The one recipient rule of the expiry radar (reminder_recipients_checked, migration 1450): the person who uploaded the current file is the responsible person.
    SELECT f.uploaded_by INTO v_creator FROM public.document_files f WHERE f.slot_id = p_slot AND f.is_current ORDER BY f.version DESC LIMIT 1;
    who := ARRAY(SELECT x.user_id FROM public.reminder_recipients_checked(s.register_key, s.region_id, v_creator, v_rule) x);
  ELSIF s.task_id IS NOT NULL THEN
    who := ARRAY(SELECT u.id FROM public.task_instances t JOIN public.users u ON u.id = t.ball_in_court_user_id AND u.status = 'active' AND u.deleted_at IS NULL WHERE t.id = s.task_id);
  END IF;
  IF cardinality(who) = 0 THEN who := ARRAY(SELECT public.p4b_admins()); END IF;
  RETURN QUERY SELECT DISTINCT x FROM unnest(who) x;
END $$;

CREATE OR REPLACE FUNCTION expiry_documents_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'expiry.documents';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'lead_days', coalesce(s.value -> 'lead_days', '[30, 14, 7]'::jsonb),
    'repeat_days', coalesce((s.value ->> 'repeat_days')::int, 0), 'recipients', CASE WHEN s.value ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN s.value ->> 'recipients' ELSE 'matrix' END, 'types', coalesce(s.value -> 'types', '[]'::jsonb), 'version', coalesce((s.value ->> 'version')::int, 0),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'can_edit', public.app_actor_is_system_admin(),
    'type_catalogue', coalesce((SELECT jsonb_agg(jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar) ORDER BY t.code) FROM public.document_types t WHERE t.has_expiry AND t.is_active), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_expiry_documents(p jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; k text; x text; seen int[] := ARRAY[]::int[]; i int := 0; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'document expiry: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'expiry.documents' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'expiry.documents';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN errs := errs || public.reg_err_item('/', 'invalid', 'An object.'); ELSE
    FOR k IN SELECT jsonb_object_keys(p) LOOP
      IF k NOT IN ('enabled', 'lead_days', 'repeat_days', 'types', 'recipients') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
    IF jsonb_typeof(p -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
    IF CASE WHEN jsonb_typeof(p -> 'lead_days') = 'array' THEN jsonb_array_length(p -> 'lead_days') NOT BETWEEN 1 AND 6 ELSE true END THEN
      errs := errs || public.reg_err_item('/lead_days', 'invalid', 'One to six whole numbers of days.');
    ELSE
      FOR x IN SELECT jsonb_array_elements_text(p -> 'lead_days') LOOP
        IF CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int > 365 ELSE true END THEN errs := errs || public.reg_err_item('/lead_days/' || i, 'invalid', 'A whole number from 0 to 365.');
        ELSIF x::int = ANY (seen) THEN errs := errs || public.reg_err_item('/lead_days/' || i, 'duplicate', 'Each lead time once.');
        ELSE seen := seen || x::int; END IF;
        i := i + 1;
      END LOOP;
    END IF;
    IF CASE WHEN jsonb_typeof(p -> 'repeat_days') = 'number' AND (p ->> 'repeat_days') ~ '^[0-9]{1,2}$' THEN (p ->> 'repeat_days')::int > 90 ELSE true END THEN
      errs := errs || public.reg_err_item('/repeat_days', 'invalid', 'A whole number from 0 to 90 (0 = no repeat).');
    END IF;
    IF p ? 'recipients' AND coalesce(p ->> 'recipients', '') NOT IN ('matrix', 'responsible', 'both') THEN errs := errs || public.reg_err_item('/recipients', 'invalid', 'matrix, responsible or both.'); END IF;
    IF jsonb_typeof(p -> 'types') IS DISTINCT FROM 'array' THEN errs := errs || public.reg_err_item('/types', 'invalid', 'A list of document type codes (empty = every type that tracks expiry).');
    ELSE
      i := 0;
      FOR x IN SELECT jsonb_array_elements_text(p -> 'types') LOOP
        IF NOT EXISTS (SELECT 1 FROM public.document_types t WHERE t.code = x AND t.has_expiry) THEN errs := errs || public.reg_err_item('/types/' || i, 'invalid', 'Not a document type that tracks expiry.'); END IF;
        i := i + 1;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur;
  after := jsonb_build_object('enabled', (p ->> 'enabled')::boolean, 'version', v + 1, 'lead_days', (SELECT jsonb_agg(x::int ORDER BY x::int) FROM jsonb_array_elements_text(p -> 'lead_days') x),
    'repeat_days', (p ->> 'repeat_days')::int, 'types', p -> 'types', 'recipients', coalesce(p ->> 'recipients', 'matrix'));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('expiry.documents', after, 'ENG-1: in-app notice before the expiry date of approved documents whose type tracks expiry (off by default; see migration 1590).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('expiry_documents_update', 'setting', 'expiry.documents', before, after, btrim(p_reason));
  RETURN public.expiry_documents_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['doc_expiry_recipients(uuid)', 'expiry_documents_json()', 'admin_save_expiry_documents(jsonb, text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION expiry_documents_json(), admin_save_expiry_documents(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
