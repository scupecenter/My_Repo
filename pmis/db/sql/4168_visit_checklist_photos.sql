-- 4168: visit checklists with a photo per item (N-075), on offline field forms (1496). Mirror: apps/api/prisma/migrations/4168_visit_checklist_photos/migration.sql (kept byte-identical).
--
-- WHAT. A new field type `check` for the form templates of Settings > Documents > Form templates: a tick-list item with an optional `photo` setting (none | optional | required).
-- A required photo is demanded only when the item is ticked. The photos of a filled form go in field_form_photos, one JPEG (data URL, 400000 characters at most) per check item.
-- Same door as the form itself: no direct grant; written by field_form_submit() (now with p_photos) and read by field_form_photo(); the region of the site is checked.
-- Additive: forms saved before keep working (a field without `photo` is "none"). No permission changes. New table: RLS on, KEEP in data_reset_plan(), pmis_reset_owner grant.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS field_form_photos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES field_form_submissions (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  field_key     text NOT NULL CHECK (field_key ~ '^[a-z0-9_]{2,30}$'),
  image         text NOT NULL CHECK (image LIKE 'data:image/jpeg;base64,%' AND char_length(image) <= 400000),
  created_at    timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (submission_id, field_key)
);
COMMENT ON TABLE field_form_photos IS 'Visit checklist photos (contract 0.15.4168): one JPEG per check item of a filled field form. Door table: written by field_form_submit(), read by field_form_photo().';
ALTER TABLE field_form_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_form_photos FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'field_form_photos' AND policyname = 'field_form_photos_door') THEN
    CREATE POLICY field_form_photos_door ON field_form_photos FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

DROP FUNCTION IF EXISTS field_form_submit(uuid, uuid, text, jsonb, text, text, timestamptz);

CREATE OR REPLACE FUNCTION admin_set_field_forms(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; f jsonb; fl jsonb; codes text[] := '{}'; keys text[]; n int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x <> 'forms')
     OR jsonb_typeof(p_body -> 'forms') <> 'array' OR jsonb_array_length(p_body -> 'forms') > 20 THEN
    PERFORM public.wfe_err1('/forms', 'invalid', 'Forms are a list of at most 20.');
  END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(p_body -> 'forms') LOOP
    IF jsonb_typeof(f) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(f) x WHERE x NOT IN ('code', 'name_en', 'name_ar', 'enabled', 'signature', 'fields'))
       OR jsonb_typeof(f -> 'code') <> 'string' OR (f ->> 'code') !~ '^[a-z0-9_]{2,30}$'
       OR jsonb_typeof(f -> 'name_en') <> 'string' OR char_length(btrim(f ->> 'name_en')) NOT BETWEEN 1 AND 80
       OR jsonb_typeof(f -> 'name_ar') <> 'string' OR char_length(btrim(f ->> 'name_ar')) > 80
       OR jsonb_typeof(f -> 'enabled') <> 'boolean' OR jsonb_typeof(f -> 'signature') <> 'boolean'
       OR jsonb_typeof(f -> 'fields') <> 'array' OR jsonb_array_length(f -> 'fields') > 30 THEN
      PERFORM public.wfe_err1('/forms', 'invalid', 'Each form is {code (2 to 30 of a-z, 0-9, _), name_en (1 to 80), name_ar (up to 80), enabled, signature, fields (at most 30)}.');
    END IF;
    IF (f ->> 'code') = ANY (codes) THEN PERFORM public.wfe_err1('/forms', 'invalid', 'A form code is used once.'); END IF;
    codes := codes || (f ->> 'code');
    keys := '{}';
    FOR fl IN SELECT value FROM jsonb_array_elements(f -> 'fields') LOOP
      IF jsonb_typeof(fl) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(fl) x WHERE x NOT IN ('key', 'label_en', 'label_ar', 'type', 'required', 'options', 'photo'))
         OR jsonb_typeof(fl -> 'key') <> 'string' OR (fl ->> 'key') !~ '^[a-z0-9_]{2,30}$'
         OR jsonb_typeof(fl -> 'label_en') <> 'string' OR char_length(btrim(fl ->> 'label_en')) NOT BETWEEN 1 AND 80
         OR jsonb_typeof(fl -> 'label_ar') <> 'string' OR char_length(btrim(fl ->> 'label_ar')) > 80
         OR jsonb_typeof(fl -> 'type') <> 'string' OR (fl ->> 'type') NOT IN ('text', 'longtext', 'number', 'yesno', 'choice', 'check')
         OR jsonb_typeof(fl -> 'required') <> 'boolean'
         OR jsonb_typeof(fl -> 'options') <> 'array'
         OR (fl ? 'photo' AND (jsonb_typeof(fl -> 'photo') <> 'string' OR (fl ->> 'photo') NOT IN ('none', 'optional', 'required') OR ((fl ->> 'photo') <> 'none' AND (fl ->> 'type') <> 'check')))
         OR ((fl ->> 'type') = 'choice' AND (jsonb_array_length(fl -> 'options') NOT BETWEEN 2 AND 20
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(fl -> 'options') o WHERE jsonb_typeof(o) <> 'string' OR char_length(btrim(o #>> '{}')) NOT BETWEEN 1 AND 60)))
         OR ((fl ->> 'type') <> 'choice' AND jsonb_array_length(fl -> 'options') <> 0) THEN
        PERFORM public.wfe_err1('/forms', 'invalid', 'Each field is {key, label_en (1 to 80), label_ar, type text|longtext|number|yesno|choice|check, required, photo none|optional|required (check only), options (2 to 20 texts for choice, else empty)}.');
      END IF;
      IF (fl ->> 'key') = ANY (keys) THEN PERFORM public.wfe_err1('/forms', 'invalid', 'A field key is used once in a form.'); END IF;
      keys := keys || (fl ->> 'key');
    END LOOP;
    n := n + 1;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('field.forms', '{"forms": []}'::jsonb, 'Field forms (1496). Changed only through admin_set_field_forms.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'field.forms' FOR UPDATE;
  cur := public.field_forms_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('field.forms') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = jsonb_build_object('forms', p_body -> 'forms') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the field forms.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('forms', p_body -> 'forms'), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'field.forms';
  res := public.field_forms_state();
  PERFORM public.log_audit_write('field_forms_update', 'setting', 'field.forms', cur, public.field_forms_cfg(), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION field_form_submit(p_site uuid, p_client uuid, p_form text, p_answers jsonb, p_signature text, p_signer text, p_captured timestamptz, p_photos jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); regs int[]; reg int; frm jsonb; r public.field_form_submissions%ROWTYPE; fl jsonb; pk text; pv text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (reg = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO r FROM public.field_form_submissions WHERE client_id = p_client;
  IF FOUND THEN
    IF r.submitted_by <> a OR r.site_id <> p_site THEN PERFORM public.wf_err('action_forbidden'); END IF;
    RETURN jsonb_build_object('id', r.id, 'replayed', true, 'submitted_at', r.submitted_at);
  END IF;
  SELECT x INTO frm FROM jsonb_array_elements(public.field_forms_cfg() -> 'forms') x WHERE x ->> 'code' = p_form;
  IF frm IS NULL OR NOT (frm ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form_code', 'unknown_form', 'This form is not available.')));
  END IF;
  IF (frm ->> 'signature')::boolean AND (p_signature IS NULL OR coalesce(btrim(p_signer), '') = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/signature', 'required', 'This form needs the signer name and a signature.')));
  END IF;
  -- Visit checklist photos (4168): {field key: JPEG data URL}. A key must be a check field of the kind with a photo setting; "required" needs a photo when the item is ticked.
  IF p_photos IS NULL OR jsonb_typeof(p_photos) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos', 'invalid', 'Photos are an object of field key to image.')));
  END IF;
  FOR pk, pv IN SELECT key, value #>> '{}' FROM jsonb_each(p_photos) LOOP
    fl := NULL;
    SELECT x INTO fl FROM jsonb_array_elements(frm -> 'fields') x WHERE x ->> 'key' = pk AND x ->> 'type' = 'check' AND coalesce(x ->> 'photo', 'none') <> 'none';
    IF fl IS NULL OR pv IS NULL OR pv NOT LIKE 'data:image/jpeg;base64,%' OR char_length(pv) > 400000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos/' || pk, 'invalid', 'A JPEG photo of a checklist item that takes one.')));
    END IF;
  END LOOP;
  FOR fl IN SELECT x FROM jsonb_array_elements(frm -> 'fields') x WHERE x ->> 'type' = 'check' AND x ->> 'photo' = 'required' LOOP
    IF (p_answers -> (fl ->> 'key')) = 'true'::jsonb AND NOT (p_photos ? (fl ->> 'key')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/photos/' || (fl ->> 'key'), 'required', 'This ticked item needs a photo.')));
    END IF;
  END LOOP;
  INSERT INTO public.field_form_submissions (client_id, form_code, site_id, region_id, answers, signature, signer_name, captured_at, submitted_by)
  VALUES (p_client, p_form, p_site, reg, p_answers, p_signature, nullif(btrim(p_signer), ''), p_captured, a)
  RETURNING * INTO r;
  INSERT INTO public.field_form_photos (submission_id, field_key, image) SELECT r.id, key, value #>> '{}' FROM jsonb_each(p_photos);
  PERFORM public.log_audit_write('field_form_submitted', 'field_form', r.id::text, NULL, jsonb_build_object('form', p_form, 'signed', p_signature IS NOT NULL, 'photos', (SELECT count(*) FROM jsonb_object_keys(p_photos))), 'field form', p_site, reg);
  RETURN jsonb_build_object('id', r.id, 'replayed', false, 'submitted_at', r.submitted_at);
END $$;

CREATE OR REPLACE FUNCTION field_forms_of_site(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; reg int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_site;
  IF reg IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (reg = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN coalesce((SELECT jsonb_agg(j ORDER BY ts DESC) FROM (
    SELECT f.submitted_at AS ts, jsonb_build_object('id', f.id, 'form_code', f.form_code, 'answers', f.answers, 'signed', f.signature IS NOT NULL,
             'signer_name', f.signer_name, 'photo_keys', coalesce((SELECT jsonb_agg(p.field_key ORDER BY p.field_key) FROM public.field_form_photos p WHERE p.submission_id = f.id), '[]'::jsonb), 'captured_at', f.captured_at, 'submitted_at', f.submitted_at,
             'submitted_by', public.wfe_user_ref(f.submitted_by)) AS j
      FROM public.field_form_submissions f WHERE f.site_id = p_site ORDER BY f.submitted_at DESC LIMIT 100) z), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION field_form_photo(p_id uuid, p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; f public.field_form_submissions%ROWTYPE; img text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.field_form_submissions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (f.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT p.image INTO img FROM public.field_form_photos p WHERE p.submission_id = p_id AND p.field_key = p_key;
  IF img IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN img;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''field_form_photos''' IN def) = 0 THEN
    IF position('''field_form_submissions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''field_form_submissions''', '''field_form_submissions'', ''field_form_photos''');
  END IF;
END $$;

ALTER TABLE public.field_form_photos OWNER TO pmis_definer;
REVOKE ALL ON public.field_form_photos FROM PUBLIC;
GRANT SELECT, INSERT ON public.field_form_photos TO pmis_definer;
GRANT SELECT, UPDATE ON public.field_form_photos TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_set_field_forms(jsonb,text,integer)', 'field_form_submit(uuid,uuid,text,jsonb,text,text,timestamptz,jsonb)', 'field_forms_of_site(uuid)', 'field_form_photo(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_field_forms(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_submit(uuid, uuid, text, jsonb, text, text, timestamptz, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_forms_of_site(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION field_form_photo(uuid, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_checklists_applied', 'workflow', NULL,
        jsonb_build_object('field_type', 'check', 'table', 'field_form_photos', 'doors', jsonb_build_array('field_form_submit', 'field_form_photo')),
        'Visit checklists with a photo per item (migration 4168).');
