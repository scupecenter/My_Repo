-- 1590_document_expiry_alerts (ENG-1, document-type expiry; also the RF licence document): an in-app expiry notice for approved document slots whose type tracks expiry.
-- Mirror: db/sql/1590_document_expiry_alerts.sql (kept identical to prisma/migrations/1590_document_expiry_alerts/migration.sql).
--
-- Source today: document_types.has_expiry (the type tracks expiry) and document_slots.valid_to (the date of the approved document). Nothing read them for an alert.
-- The RF frequency licence is a document slot too (rf_design.frequency_license_doc_id), so it is covered by its slot date; rf_design.frequency_license_date is not read.
--
--   1. The setting `expiry.documents` = {"enabled": false, "version": 0, "lead_days": [30, 14, 7], "repeat_days": 0, "types": []}. OFF by default: nothing is sent until a
--      System Admin turns it on. `types` limits it to those document type codes (empty = every type that tracks expiry). `repeat_days` (0 to 90): 0 sends one notice per
--      lead step and one when the date has passed; a number sends the "expired" notice again every that many days until the date is renewed.
--   2. doc_expiry_recipients(slot): who is told. The holders of the Matrix row of the slot's register (register slot) or the current holder of the slot's task (task slot),
--      else the System Admins. This one function is the single place to change the recipient rule. No right is created.
--   3. doc_expiry_notify(day): the daily job calls it (after the expiry radar). One notice per slot, date and step (dedupe in contractor_alerts_sent, kinds doc_expiry_<step>), kind
--      `expiry_radar` so mail follows mail.notification_kinds as for the other sources. Changes no document, slot or date.
--   4. expiry_documents_json() and admin_save_expiry_documents(): read by every signed-in user, written by a System Admin with reason, step-up and If-Match, audited
--      (the pattern of mail.policy 0364 and approvals.limits 1420).
-- No new table, column, grant or permission: the definer already reads document_slots, document_types, sites, task_instances and writes contractor_alerts_sent and notifications.
-- Idempotent: the setting only when absent, CREATE OR REPLACE.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('expiry.documents', '{"enabled": false, "version": 0, "lead_days": [30, 14, 7], "repeat_days": 0, "types": []}'::jsonb,
        'ENG-1: in-app notice before the expiry date of approved documents whose type tracks expiry (off by default; see migration 1590).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION doc_expiry_recipients(p_slot uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; who uuid[] := ARRAY[]::uuid[]; lvl text; cell uuid;
BEGIN
  SELECT ds.task_id, ds.register_key, ds.region_id INTO s FROM public.document_slots ds WHERE ds.id = p_slot;
  IF NOT FOUND THEN RETURN; END IF;
  IF s.register_key IS NOT NULL THEN
    FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
      cell := public.reg_cell_row(s.register_key, s.region_id, lvl);
      IF cell IS NULL THEN CONTINUE; END IF;
      who := who || ARRAY(SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, s.region_id, public.reg_module(s.register_key), 'entry') e);
    END LOOP;
  ELSIF s.task_id IS NOT NULL THEN
    who := ARRAY(SELECT u.id FROM public.task_instances t JOIN public.users u ON u.id = t.ball_in_court_user_id AND u.status = 'active' AND u.deleted_at IS NULL WHERE t.id = s.task_id);
  END IF;
  IF cardinality(who) = 0 THEN who := ARRAY(SELECT public.p4b_admins()); END IF;
  RETURN QUERY SELECT DISTINCT x FROM unnest(who) x;
END $$;

CREATE OR REPLACE FUNCTION doc_expiry_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today()); cfg jsonb; leads integer[]; repeat_n integer; codes text[]; s record; lead integer; tier integer; days_left integer;
  step text; v_title text; u uuid; n integer := 0; nth integer; rows_n integer;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'expiry_radar' THEN RAISE EXCEPTION 'job context required' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: only the signed expiry_radar job
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.documents';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads FROM jsonb_array_elements_text(coalesce(cfg -> 'lead_days', '[]'::jsonb)) x WHERE x ~ '^[0-9]{1,3}$';
  IF coalesce(array_length(leads, 1), 0) = 0 THEN RETURN 0; END IF;
  repeat_n := CASE WHEN (cfg ->> 'repeat_days') ~ '^[0-9]{1,2}$' THEN (cfg ->> 'repeat_days')::integer ELSE 0 END;
  codes := ARRAY(SELECT jsonb_array_elements_text(coalesce(cfg -> 'types', '[]'::jsonb)));
  FOR s IN
    SELECT ds.id, ds.valid_to AS dt, dt2.code AS tcode, dt2.name_en AS tname, st.site_code
    FROM public.document_slots ds
    JOIN public.document_types dt2 ON dt2.id = ds.doc_type_id AND dt2.has_expiry AND dt2.is_active
    LEFT JOIN public.sites st ON st.id = ds.site_id
    WHERE ds.status = 'approved' AND ds.valid_to IS NOT NULL AND ds.valid_to <= d + leads[array_length(leads, 1)]
      AND (cardinality(codes) = 0 OR dt2.code = ANY (codes))
      AND (ds.valid_to >= d OR repeat_n > 0)
    ORDER BY ds.valid_to, ds.id
  LOOP
    days_left := s.dt - d;
    IF days_left >= 0 THEN
      tier := NULL;
      FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
      IF tier IS NULL THEN CONTINUE; END IF;
      step := 'doc_expiry_' || tier::text;
    ELSE
      step := 'doc_expiry_expired';
    END IF;
    nth := NULL;
    INSERT INTO public.contractor_alerts_sent (kind, ref_id, detail, last_sent_on, times) VALUES (step, s.id, s.dt::text, d, 1)
    ON CONFLICT (kind, ref_id, detail) DO UPDATE SET last_sent_on = d, times = contractor_alerts_sent.times + 1
      WHERE step = 'doc_expiry_expired' AND repeat_n > 0 AND contractor_alerts_sent.last_sent_on <= d - repeat_n
    RETURNING times INTO nth;
    IF nth IS NULL THEN CONTINUE; END IF;
    v_title := CASE WHEN days_left >= 0 THEN 'Document expiry in ' || tier::text || ' days or less: ' ELSE 'Document expired: ' END
               || s.tname || ' (' || coalesce(s.site_code, 'all sites') || ', ' || to_char(s.dt, 'YYYY-MM-DD') || ')' || CASE WHEN nth > 1 THEN ' reminder ' || (nth - 1)::text ELSE '' END;
    FOR u IN SELECT x FROM public.doc_expiry_recipients(s.id) x LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'expiry_radar', v_title,
              CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left' ELSE 'The date has passed' END || ' (valid to ' || to_char(s.dt, 'YYYY-MM-DD') || '). Open the document to upload the renewed copy. Information only: nothing is blocked.',
              '/documents');
      GET DIAGNOSTICS rows_n = ROW_COUNT;
      n := n + rows_n;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION expiry_documents_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'expiry.documents';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'lead_days', coalesce(s.value -> 'lead_days', '[30, 14, 7]'::jsonb),
    'repeat_days', coalesce((s.value ->> 'repeat_days')::int, 0), 'types', coalesce(s.value -> 'types', '[]'::jsonb), 'version', coalesce((s.value ->> 'version')::int, 0),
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
      IF k NOT IN ('enabled', 'lead_days', 'repeat_days', 'types') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
    IF jsonb_typeof(p -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
    IF (CASE WHEN jsonb_typeof(p -> 'lead_days') = 'array' THEN jsonb_array_length(p -> 'lead_days') NOT BETWEEN 1 AND 6 ELSE true END) THEN
      errs := errs || public.reg_err_item('/lead_days', 'invalid', 'One to six whole numbers of days.');
    ELSE
      FOR x IN SELECT jsonb_array_elements_text(p -> 'lead_days') LOOP
        IF (CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int > 365 ELSE true END) THEN errs := errs || public.reg_err_item('/lead_days/' || i, 'invalid', 'A whole number from 0 to 365.');
        ELSIF x::int = ANY (seen) THEN errs := errs || public.reg_err_item('/lead_days/' || i, 'duplicate', 'Each lead time once.');
        ELSE seen := seen || x::int; END IF;
        i := i + 1;
      END LOOP;
    END IF;
    IF (CASE WHEN jsonb_typeof(p -> 'repeat_days') = 'number' AND (p ->> 'repeat_days') ~ '^[0-9]{1,2}$' THEN (p ->> 'repeat_days')::int > 90 ELSE true END) THEN
      errs := errs || public.reg_err_item('/repeat_days', 'invalid', 'A whole number from 0 to 90 (0 = no repeat).');
    END IF;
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
    'repeat_days', (p ->> 'repeat_days')::int, 'types', p -> 'types');
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('expiry.documents', after, 'ENG-1: in-app notice before the expiry date of approved documents whose type tracks expiry (off by default; see migration 1590).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('expiry_documents_update', 'setting', 'expiry.documents', before, after, btrim(p_reason));
  RETURN public.expiry_documents_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['doc_expiry_recipients(uuid)', 'doc_expiry_notify(date)', 'expiry_documents_json()', 'admin_save_expiry_documents(jsonb, text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION doc_expiry_notify(date), expiry_documents_json(), admin_save_expiry_documents(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
