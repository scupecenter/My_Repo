-- 4243_public_intake_forms: public/external intake form over a register (registers review 2026-12-05, gap I-5; docs/plans/2026-12-05-public-intake-forms.md).
--
-- External people submit a record without an account (Monday WorkForms / Airtable Forms pattern). A form is an admin-defined view over a
-- register: which fields, which of them required, which site the records land in, an expiry, a submission cap. Nothing is written to a
-- register on submit — the submission waits as 'pending' until an entry holder or an admin accepts it (accept inserts an entry-state
-- register_records row through the normal validation triggers) or rejects it. The public web form page and the unauthenticated API endpoint
-- are a follow-up slice; this PR is the data + doors. No trigger added; no grant, role or permission key changes. Reset: forms 'keep',
-- submissions 'log'. Mirror: db/sql/4243_public_intake_forms.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.public_forms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key    text NOT NULL REFERENCES public.register_definitions (register_key) ON UPDATE CASCADE,
  token           text NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{32}$'),
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  fields          jsonb NOT NULL DEFAULT '[]'::jsonb,
  required        jsonb NOT NULL DEFAULT '[]'::jsonb,
  site_id         uuid REFERENCES public.sites (id),
  enabled         boolean NOT NULL DEFAULT true,
  expires_at      timestamptz,
  max_submissions integer CHECK (max_submissions IS NULL OR max_submissions BETWEEN 1 AND 100000),
  created_by      uuid REFERENCES public.users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.public_form_submissions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id    uuid NOT NULL REFERENCES public.public_forms (id) ON DELETE CASCADE,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  record_id  uuid REFERENCES public.register_records (entity_id),
  note       text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES public.users (id),
  reviewed_at timestamptz
);
CREATE INDEX IF NOT EXISTS public_form_submissions_form ON public.public_form_submissions (form_id, created_at);
CREATE INDEX IF NOT EXISTS public_form_submissions_pending ON public.public_form_submissions (form_id) WHERE status = 'pending';

ALTER TABLE public.public_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_forms FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.public_forms FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.public_form_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_form_submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.public_form_submissions FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- The form's field list: every code an active, non-derived field of the register, of a type a stranger may fill; required a subset of it.
CREATE OR REPLACE FUNCTION public.public_form_check_fields(p_register text, p_fields jsonb, p_required jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE bad text; req text;
BEGIN
  IF jsonb_typeof(p_fields) <> 'array' OR jsonb_array_length(p_fields) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fields', 'invalid', 'At least one field.')));
  END IF;
  IF jsonb_typeof(p_required) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/required', 'invalid', 'An array of field codes.')));
  END IF;
  SELECT f.code INTO bad FROM jsonb_array_elements_text(p_fields) f(code)
   WHERE NOT EXISTS (SELECT 1 FROM public.register_fields rf WHERE rf.register_key = p_register AND rf.code = f.code AND rf.is_active AND NOT rf.derived
                      AND rf.field_type IN ('text', 'number', 'date', 'list', 'yes_no')) LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fields', 'unknown_field', 'Not a fillable field of this register: ' || bad)));
  END IF;
  SELECT r.code INTO req FROM jsonb_array_elements_text(p_required) r(code) WHERE NOT (p_fields @> to_jsonb(r.code)) LIMIT 1;
  IF req IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/required', 'not_in_fields', 'Required but not on the form: ' || req)));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.public_form_create(p_register text, p_name text, p_fields jsonb, p_required jsonb, p_site_id uuid,
  p_expires_at timestamptz, p_max_submissions integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE fid uuid; tok text := encode(gen_random_bytes(16), 'hex');
BEGIN
  PERFORM public.calc_require_admin('settings', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = p_register) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such register.'));
  END IF;
  IF p_site_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such site.'));
  END IF;
  PERFORM public.public_form_check_fields(p_register, p_fields, p_required);
  INSERT INTO public.public_forms (register_key, token, name, fields, required, site_id, expires_at, max_submissions, created_by)
  VALUES (p_register, tok, btrim(p_name), p_fields, p_required, p_site_id, p_expires_at, p_max_submissions, public.app_actor()) RETURNING id INTO fid;
  PERFORM public.log_audit_write('public_form_create', 'public_form', fid::text, NULL,
    jsonb_build_object('register_key', p_register, 'name', btrim(p_name)), btrim(p_reason));
  RETURN jsonb_build_object('id', fid, 'token', tok, 'register_key', p_register);
END $$;

CREATE OR REPLACE FUNCTION public.public_form_update(p_id uuid, p_name text, p_fields jsonb, p_required jsonb, p_site_id uuid,
  p_enabled boolean, p_expires_at timestamptz, p_max_submissions integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb; f public.public_forms%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('settings', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO f FROM public.public_forms WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.')); END IF;
  IF p_site_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such site.'));
  END IF;
  PERFORM public.public_form_check_fields(f.register_key, p_fields, p_required);
  SELECT to_jsonb(x) INTO before FROM public.public_forms x WHERE x.id = p_id;
  UPDATE public.public_forms SET name = btrim(p_name), fields = p_fields, required = p_required, site_id = p_site_id, enabled = p_enabled,
    expires_at = p_expires_at, max_submissions = p_max_submissions, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('public_form_update', 'public_form', p_id::text, before,
    jsonb_build_object('name', btrim(p_name), 'enabled', p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id);
END $$;

-- The public read of a form: definition only, never the token, and only while it is live.
CREATE OR REPLACE FUNCTION public.public_form_json(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f public.public_forms%ROWTYPE;
BEGIN
  SELECT * INTO f FROM public.public_forms WHERE token = p_token;
  IF NOT FOUND OR NOT f.enabled OR (f.expires_at IS NOT NULL AND f.expires_at < now()) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.'));
  END IF;
  RETURN jsonb_build_object('id', f.id, 'register_key', f.register_key, 'name', f.name, 'site_id', f.site_id,
    'expires_at', f.expires_at,
    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', rf.code, 'label_en', rf.label_en, 'label_ar', rf.label_ar,
        'field_type', rf.field_type, 'options', rf.options, 'required', (f.required @> to_jsonb(rf.code))) ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements_text(f.fields) WITH ORDINALITY x(code, ord)
      JOIN public.register_fields rf ON rf.register_key = f.register_key AND rf.code = x.code));
END $$;

-- Submit without an account. Light validation only (the record itself is validated on accept): keys on the form, required present,
-- number/date/list shapes. At most 20 pending submissions per form per hour (anti-spam), and never past max_submissions.
CREATE OR REPLACE FUNCTION public.public_form_submit(p_token text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f public.public_forms%ROWTYPE; sid uuid; bad text; k text; ft text; v jsonb; recent int; total int;
BEGIN
  SELECT * INTO f FROM public.public_forms WHERE token = p_token;
  IF NOT FOUND OR NOT f.enabled OR (f.expires_at IS NOT NULL AND f.expires_at < now()) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.'));
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data', 'invalid', 'An object of field values.')));
  END IF;
  SELECT count(*) INTO recent FROM public.public_form_submissions WHERE form_id = f.id AND status = 'pending' AND created_at > now() - interval '1 hour';
  IF recent >= 20 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form', 'too_many', 'Too many submissions in the last hour.'))); END IF;
  SELECT count(*) INTO total FROM public.public_form_submissions WHERE form_id = f.id;
  IF f.max_submissions IS NOT NULL AND total >= f.max_submissions THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form', 'closed', 'This form is closed.')));
  END IF;
  SELECT k INTO bad FROM jsonb_object_keys(p_data) k WHERE NOT (f.fields @> to_jsonb(k)) LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || bad, 'unknown_field', 'Not a field of this form.')));
  END IF;
  SELECT r.code INTO bad FROM jsonb_array_elements_text(f.required) r(code) WHERE p_data ->> r.code IS NULL OR btrim(p_data ->> r.code) = '' LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || bad, 'required', 'Required.')));
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(p_data) LOOP
    SELECT field_type INTO ft FROM public.register_fields WHERE register_key = f.register_key AND code = k;
    IF ft = 'number' AND jsonb_typeof(v) <> 'number' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'A number.')));
    ELSIF ft = 'date' AND (jsonb_typeof(v) <> 'string' OR v #>> '{}' !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'A date (YYYY-MM-DD).')));
    ELSIF ft = 'list' AND jsonb_typeof(v) <> 'string' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'One of the list options.')));
    ELSIF ft = 'yes_no' AND jsonb_typeof(v) <> 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'Yes or no.')));
    END IF;
  END LOOP;
  INSERT INTO public.public_form_submissions (form_id, data) VALUES (f.id, p_data) RETURNING id INTO sid;
  RETURN jsonb_build_object('id', sid, 'status', 'pending');
END $$;

-- Review a pending submission. Accept inserts an entry-state record through the normal validation triggers; reject only records the note.
CREATE OR REPLACE FUNCTION public.public_form_review(p_id uuid, p_action text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.public_form_submissions%ROWTYPE; f public.public_forms%ROWTYPE; reg int; ent uuid; me uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.public_form_submissions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such submission.')); END IF;
  IF s.status <> 'pending' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'Already reviewed.'))); END IF;
  SELECT * INTO f FROM public.public_forms WHERE id = s.form_id;
  SELECT region_id INTO reg FROM public.sites WHERE id = f.site_id;
  IF NOT public.app_actor_is_admin('settings', 'edit') AND NOT EXISTS (
      SELECT 1 FROM public.reg_entry_holders(f.register_key, reg) e WHERE e.user_id = me) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such submission.'));
  END IF;
  IF p_action = 'reject' THEN
    UPDATE public.public_form_submissions SET status = 'rejected', note = nullif(btrim(coalesce(p_note, '')), ''), reviewed_by = me, reviewed_at = now() WHERE id = p_id;
    RETURN jsonb_build_object('id', p_id, 'status', 'rejected');
  END IF;
  IF p_action <> 'accept' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action', 'invalid', 'accept or reject.'))); END IF;
  INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
  VALUES (gen_random_uuid(), f.register_key, f.site_id, reg, false, true, 'entry', 1, 3, 0, me, s.data) RETURNING entity_id INTO ent;
  UPDATE public.public_form_submissions SET status = 'accepted', record_id = ent, note = nullif(btrim(coalesce(p_note, '')), ''), reviewed_by = me, reviewed_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'status', 'accepted', 'record_id', ent);
END $$;

-- data reset (0152): forms are configuration (keep), submissions are evidence (log).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''public_forms''' IN def) = 0 THEN
    IF position('(''workflow_definitions'', ''keep'')' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep anchor was not found'; END IF;
    def := replace(def, '(''workflow_definitions'', ''keep'')', '(''workflow_definitions'', ''keep''), (''public_forms'', ''keep'')');
  END IF;
  IF position('''public_form_submissions''' IN def) = 0 THEN
    IF position('(''job_runs'', ''log'')' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log anchor was not found'; END IF;
    def := replace(def, '(''job_runs'', ''log'')', '(''job_runs'', ''log''), (''public_form_submissions'', ''log'')');
  END IF;
  EXECUTE def;
END $$;

ALTER TABLE public.public_forms OWNER TO pmis_definer;
ALTER TABLE public.public_form_submissions OWNER TO pmis_definer;
REVOKE ALL ON public.public_forms, public.public_form_submissions FROM PUBLIC;
GRANT SELECT ON public.public_forms, public.public_form_submissions TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.public_forms, public.public_form_submissions TO pmis_definer;
GRANT SELECT ON public.register_records, public.register_fields, public.register_definitions, public.sites TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.public_form_check_fields(text, jsonb, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.public_form_json(text) OWNER TO pmis_definer;
  ALTER FUNCTION public.public_form_submit(text, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION public.public_form_review(uuid, text, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.public_form_check_fields(text, jsonb, jsonb), public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text),
    public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text), public.public_form_json(text),
    public.public_form_submit(text, jsonb), public.public_form_review(uuid, text, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.public_form_check_fields(text, jsonb, jsonb), public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text),
    public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text), public.public_form_json(text),
    public.public_form_submit(text, jsonb), public.public_form_review(uuid, text, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text),
      public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text), public.public_form_json(text),
      public.public_form_submit(text, jsonb), public.public_form_review(uuid, text, text, text) TO pmis_app;
  END IF;
END $$;
