-- ---------------------------------------------------------------------------------------------------------------------
-- 1843_masked_fields: one masking list shared by the AI side and the BI feed, kept in Settings (privacy.masked_fields).
-- Mirror: db/sql/1843_masked_fields.sql (kept identical to prisma/migrations/1843_masked_fields/migration.sql). Stacked on 1821.
-- Each entry names a field code and a scope flag: ai, feed or both. Sensitive fields are seeded masked ON (scope both).
-- Masked means OMITTED - the field never leaves the system for that consumer; there is no placeholder.
-- Managed by a System Admin through admin_set_masked_fields (reason, If-Match version, audit row masked_fields_update). No new permission key.
-- The consumers read the same door: masked_fields_for('feed') for the BI feed, masked_fields_for('ai') for the AI side.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('privacy.masked_fields', '{"fields": [
    {"field": "national_id", "scope": "both", "note_en": "National id number", "note_ar": "الرقم الوطني"},
    {"field": "phone", "scope": "both", "note_en": "Phone number", "note_ar": "رقم الهاتف"},
    {"field": "email", "scope": "both", "note_en": "Email address", "note_ar": "البريد الإلكتروني"},
    {"field": "address", "scope": "both", "note_en": "Home or site address of a person", "note_ar": "عنوان السكن أو الموقع الخاص بشخص"},
    {"field": "salary", "scope": "both", "note_en": "Salary or pay amount", "note_ar": "الراتب أو الأجر"},
    {"field": "iban", "scope": "both", "note_en": "Bank account / IBAN", "note_ar": "الحساب المصرفي / IBAN"}
  ]}'::jsonb,
        'Masked fields (1843): omitted from the AI context and the BI feed per scope. Changed only through admin_set_masked_fields.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_masked_fields ON settings;
DROP TRIGGER IF EXISTS b_settings_masked_fields_update ON settings;
DROP TRIGGER IF EXISTS b_settings_masked_fields_delete ON settings;
CREATE TRIGGER b_settings_masked_fields BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'privacy.masked_fields') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_masked_fields_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'privacy.masked_fields' OR NEW.key = 'privacy.masked_fields') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_masked_fields_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'privacy.masked_fields') EXECUTE FUNCTION settings_guarded_keys();

-- The parsed list: only well-formed entries survive (a field code, scope ai|feed|both, optional EN/AR notes).
CREATE OR REPLACE FUNCTION masked_fields_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; out jsonb := '[]'::jsonb; e jsonb;
BEGIN
  SELECT value -> 'fields' INTO v FROM public.settings WHERE key = 'privacy.masked_fields';
  IF v IS NULL OR jsonb_typeof(v) <> 'array' THEN v := '[]'::jsonb; END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(v) LOOP
    IF jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'field') = 'string' AND (e ->> 'field') ~ '^[a-z][a-z0-9_]{0,59}$'
       AND coalesce(e ->> 'scope', '') IN ('ai', 'feed', 'both') THEN
      out := out || jsonb_build_object('field', e ->> 'field', 'scope', e ->> 'scope',
        'note_en', coalesce(e ->> 'note_en', ''), 'note_ar', coalesce(e ->> 'note_ar', ''));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('fields', out);
END $$;

-- The field codes one consumer omits: its own scope plus the shared ones.
CREATE OR REPLACE FUNCTION masked_fields_for(p_scope text) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- in-DB proof (reader): a signed-in person or any signed job context; an unsigned session is refused.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'permission denied: a signed-in session or a signed job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_scope, '') NOT IN ('ai', 'feed') THEN RAISE EXCEPTION 'masked fields: not a scope' USING ERRCODE = 'check_violation'; END IF;
  RETURN coalesce((SELECT array_agg(f ->> 'field' ORDER BY f ->> 'field')
                     FROM jsonb_array_elements(public.masked_fields_cfg() -> 'fields') f
                    WHERE f ->> 'scope' IN (p_scope, 'both')), ARRAY[]::text[]);
END $$;

CREATE OR REPLACE FUNCTION masked_fields_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.masked_fields_cfg();
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO s FROM public.settings WHERE key = 'privacy.masked_fields';
  RETURN jsonb_build_object('fields', c -> 'fields',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('privacy.masked_fields'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_masked_fields(p_fields jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; e jsonb; i int := 0; clean jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_fields IS NULL OR jsonb_typeof(p_fields) <> 'array' OR jsonb_array_length(p_fields) > 200 THEN
    PERFORM public.wfe_err1('/fields', 'invalid', 'A list of at most 200 field entries.');
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_fields) LOOP
    IF jsonb_typeof(e) <> 'object' OR jsonb_typeof(e -> 'field') <> 'string' OR (e ->> 'field') !~ '^[a-z][a-z0-9_]{0,59}$' THEN
      PERFORM public.wfe_err1(('/fields/' || i || '/field'), 'invalid', 'A field code: lower case letters, digits and underscores, at most 60 characters.');
    END IF;
    IF coalesce(e ->> 'scope', '') NOT IN ('ai', 'feed', 'both') THEN
      PERFORM public.wfe_err1(('/fields/' || i || '/scope'), 'invalid', 'The scope is ai, feed or both.');
    END IF;
    IF char_length(coalesce(e ->> 'note_en', '')) > 200 OR char_length(coalesce(e ->> 'note_ar', '')) > 200 THEN
      PERFORM public.wfe_err1(('/fields/' || i || '/note'), 'invalid', 'A note is at most 200 characters.');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(clean) c WHERE c ->> 'field' = e ->> 'field' AND c ->> 'scope' = e ->> 'scope') THEN
      PERFORM public.wfe_err1(('/fields/' || i || '/field'), 'duplicate', 'Each field and scope pair is listed once.');
    END IF;
    clean := clean || jsonb_build_object('field', e ->> 'field', 'scope', e ->> 'scope',
      'note_en', coalesce(e ->> 'note_en', ''), 'note_ar', coalesce(e ->> 'note_ar', ''));
    i := i + 1;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('privacy.masked_fields', '{"fields": []}'::jsonb,
          'Masked fields (1843): omitted from the AI context and the BI feed per scope. Changed only through admin_set_masked_fields.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'privacy.masked_fields' FOR UPDATE;
  cur := public.masked_fields_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'fields') = clean THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the masking list in force.')); END IF;
  UPDATE public.settings SET value = jsonb_build_object('fields', clean), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'privacy.masked_fields';
  res := public.masked_fields_state();
  PERFORM public.log_audit_write('masked_fields_update', 'setting', 'privacy.masked_fields', cur -> 'fields', res -> 'fields', btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['masked_fields_cfg()', 'masked_fields_for(text)', 'masked_fields_state()', 'admin_set_masked_fields(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION masked_fields_for(text), masked_fields_state(), admin_set_masked_fields(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('masked_fields_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'privacy.masked_fields', 'scopes', jsonb_build_array('ai', 'feed', 'both'),
          'read', jsonb_build_array('masked_fields_for'), 'write', jsonb_build_array('admin_set_masked_fields'), 'audit', jsonb_build_array('masked_fields_update')),
        'Masked fields list (migration 1843): seeded sensitive fields masked ON for both the AI side and the BI feed.');
