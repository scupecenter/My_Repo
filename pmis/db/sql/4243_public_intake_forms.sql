-- 4243_public_intake_forms: public/external intake form over a register (registers review 2026-12-05, gap I-5; docs/plans/2026-12-05-public-intake-forms.md).
--
-- External people submit a record without an account (Monday WorkForms / Airtable Forms pattern). A form is an admin-defined view over a
-- register: which fields, which of them required, which site the records land in, an expiry, a submission cap. Nothing is written to a
-- register on submit — the submission waits as 'pending' until an entry holder or an admin accepts it (accept inserts an entry-state
-- register_records row through the normal validation triggers) or rejects it. The public web form page and the unauthenticated API endpoint
-- are a follow-up slice; this PR is the data + doors. No trigger added; no grant, role or permission key changes. Reset: forms 'keep',
-- submissions 'log'. Mirror: db/sql/4243_public_intake_forms.sql (kept byte-identical).
-- Token storage (OWASP P-M6): only the SHA-256 hash of the 32-hex link token is stored (token_hash, as api_tokens 0890); the plaintext
-- token is returned once by public_form_create and never again (the list cannot show it), and the public doors look the form up by hash.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.public_forms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key    text NOT NULL REFERENCES public.register_definitions (register_key) ON UPDATE CASCADE,
  token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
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

-- A database that already ran an earlier draft of this migration stored the token in plaintext: convert it in place to its hash so
-- existing links keep working and no plaintext remains. Fresh databases already have token_hash and skip this.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'public_forms' AND column_name = 'token')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'public_forms' AND column_name = 'token_hash') THEN
    ALTER TABLE public.public_forms ADD COLUMN token_hash text;
    UPDATE public.public_forms SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex');
    ALTER TABLE public.public_forms ALTER COLUMN token_hash SET NOT NULL;
    ALTER TABLE public.public_forms ADD CONSTRAINT public_forms_token_hash_key UNIQUE (token_hash);
    ALTER TABLE public.public_forms ADD CONSTRAINT public_forms_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$');
    ALTER TABLE public.public_forms DROP COLUMN token;
  END IF;
END $$;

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
  INSERT INTO public.public_forms (register_key, token_hash, name, fields, required, site_id, expires_at, max_submissions, created_by)
  VALUES (p_register, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), btrim(p_name), p_fields, p_required, p_site_id, p_expires_at, p_max_submissions, public.app_actor()) RETURNING id INTO fid;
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
  SELECT to_jsonb(x) - 'token_hash' INTO before FROM public.public_forms x WHERE x.id = p_id;
  UPDATE public.public_forms SET name = btrim(p_name), fields = p_fields, required = p_required, site_id = p_site_id, enabled = p_enabled,
    expires_at = p_expires_at, max_submissions = p_max_submissions, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('public_form_update', 'public_form', p_id::text, before,
    jsonb_build_object('name', btrim(p_name), 'enabled', p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id);
END $$;

-- The public read of a form: definition only, never the token and never the site, and only while the switch is on and the form is live.
CREATE OR REPLACE FUNCTION public.public_form_json(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f public.public_forms%ROWTYPE;
BEGIN
  IF NOT (public.public_forms_config_value() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.'));
  END IF;
  SELECT * INTO f FROM public.public_forms WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR NOT f.enabled OR (f.expires_at IS NOT NULL AND f.expires_at < now()) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.'));
  END IF;
  RETURN jsonb_build_object('register_key', f.register_key, 'name', f.name, 'expires_at', f.expires_at,
    'max_value_chars', (public.public_forms_config_value() ->> 'max_value_chars')::int,
    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', rf.code, 'label_en', rf.label_en, 'label_ar', rf.label_ar,
        'field_type', rf.field_type, 'options', rf.options, 'required', (f.required @> to_jsonb(rf.code))) ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements_text(f.fields) WITH ORDINALITY x(code, ord)
      JOIN public.register_fields rf ON rf.register_key = f.register_key AND rf.code = x.code));
END $$;

-- Submit without an account. Light validation only (the record itself is validated on accept): the switch is on, keys on the form, required present,
-- shapes, sizes. Anti-spam: the per form hourly limit and the cap of pending rows (both in Settings), the form's own max_submissions. One advisory lock per
-- form makes the counts and the insert atomic, so parallel requests cannot pass the limit together.
CREATE OR REPLACE FUNCTION public.public_form_submit(p_token text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f public.public_forms%ROWTYPE; sid uuid; bad text; k text; ft text; v jsonb; recent int; total int; pend int; cfg jsonb := public.public_forms_config_value();
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.'));
  END IF;
  SELECT * INTO f FROM public.public_forms WHERE token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  IF NOT FOUND OR NOT f.enabled OR (f.expires_at IS NOT NULL AND f.expires_at < now()) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such form.'));
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data', 'invalid', 'An object of field values.')));
  END IF;
  IF octet_length(p_data::text) > 20000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data', 'too_large', 'The submission is too large (20000 bytes at most).')));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(f.id::text));
  SELECT count(*) INTO recent FROM public.public_form_submissions WHERE form_id = f.id AND created_at > now() - interval '1 hour';
  IF recent >= (cfg ->> 'per_form_per_hour')::int THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form', 'too_many', 'Too many submissions in the last hour.'))); END IF;
  SELECT count(*) FILTER (WHERE status = 'pending'), count(*) INTO pend, total FROM public.public_form_submissions WHERE form_id = f.id;
  IF pend >= (cfg ->> 'max_pending')::int THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form', 'too_many', 'Too many submissions are waiting for review.'))); END IF;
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
    IF jsonb_typeof(v) = 'string' AND char_length(v #>> '{}') > (cfg ->> 'max_value_chars')::int THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'too_long', 'Too long.')));
    END IF;
    IF jsonb_typeof(v) IN ('object', 'array') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'A single value.')));
    END IF;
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

-- Review a pending submission. Accept inserts an entry-state record (the data cleaned by reg_clean_data first, so it passes the register rules; a form with
-- no site cannot be accepted); reject only records the note. Both are audited.
CREATE OR REPLACE FUNCTION public.public_form_review(p_id uuid, p_action text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.public_form_submissions%ROWTYPE; f public.public_forms%ROWTYPE; reg int; ent uuid; me uuid := public.app_actor(); clean jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.public_form_submissions WHERE id = p_id FOR UPDATE;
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
    PERFORM public.log_audit_write('public_form_reject', 'public_form_submission', p_id::text, NULL, jsonb_build_object('form_id', s.form_id), btrim(p_reason));
    RETURN jsonb_build_object('id', p_id, 'status', 'rejected');
  END IF;
  IF p_action <> 'accept' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action', 'invalid', 'accept or reject.'))); END IF;
  IF f.site_id IS NULL OR reg IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/form', 'no_site', 'The form has no site, so a record cannot be created from it.')));
  END IF;
  clean := public.reg_clean_data(f.register_key, s.data);
  INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
  VALUES (gen_random_uuid(), f.register_key, f.site_id, reg, false, true, 'entry', 1, 3, 0, me, clean) RETURNING entity_id INTO ent;
  UPDATE public.public_form_submissions SET status = 'accepted', record_id = ent, note = nullif(btrim(coalesce(p_note, '')), ''), reviewed_by = me, reviewed_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('public_form_accept', 'public_form_submission', p_id::text, NULL, jsonb_build_object('form_id', s.form_id, 'record_id', ent), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'accepted', 'record_id', ent);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The switch and the limits (Settings > Registers > Public forms). OFF by default: while off, both public doors answer "no such form".
-- The setting changes only through admin_set_public_forms_config (System Admin, reason, If-Match version, audited).
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('public_forms.config', '{"enabled": false, "per_form_per_hour": 20, "max_pending": 200, "max_value_chars": 1000, "per_ip_per_hour": 10, "honeypot": true}'::jsonb,
  'I-5 (4243): public intake forms, the switch (off) and the limits. Changed only through admin_set_public_forms_config.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_public_forms ON public.settings;
DROP TRIGGER IF EXISTS b_settings_public_forms_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_public_forms_delete ON public.settings;
CREATE TRIGGER b_settings_public_forms BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'public_forms.config') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_public_forms_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'public_forms.config' OR NEW.key = 'public_forms.config') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_public_forms_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'public_forms.config') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value made safe: a wrong shape reads as its default (off, the limits above).
CREATE OR REPLACE FUNCTION public.public_forms_config_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'public_forms.config';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') = 'boolean' AND (v ->> 'enabled')::boolean, false),
    'honeypot', coalesce(jsonb_typeof(v -> 'honeypot') <> 'boolean' OR (v ->> 'honeypot')::boolean, true),
    'per_form_per_hour', CASE WHEN jsonb_typeof(v -> 'per_form_per_hour') = 'number' AND (v ->> 'per_form_per_hour')::numeric BETWEEN 1 AND 1000 AND (v ->> 'per_form_per_hour')::numeric = floor((v ->> 'per_form_per_hour')::numeric) THEN (v ->> 'per_form_per_hour')::int ELSE 20 END,
    'per_ip_per_hour', CASE WHEN jsonb_typeof(v -> 'per_ip_per_hour') = 'number' AND (v ->> 'per_ip_per_hour')::numeric BETWEEN 1 AND 1000 AND (v ->> 'per_ip_per_hour')::numeric = floor((v ->> 'per_ip_per_hour')::numeric) THEN (v ->> 'per_ip_per_hour')::int ELSE 10 END,
    'max_pending', CASE WHEN jsonb_typeof(v -> 'max_pending') = 'number' AND (v ->> 'max_pending')::numeric BETWEEN 1 AND 10000 AND (v ->> 'max_pending')::numeric = floor((v ->> 'max_pending')::numeric) THEN (v ->> 'max_pending')::int ELSE 200 END,
    'max_value_chars', CASE WHEN jsonb_typeof(v -> 'max_value_chars') = 'number' AND (v ->> 'max_value_chars')::numeric BETWEEN 20 AND 2000 AND (v ->> 'max_value_chars')::numeric = floor((v ->> 'max_value_chars')::numeric) THEN (v ->> 'max_value_chars')::int ELSE 1000 END);
END $$;

-- Read by the public API before it counts an address (no actor needed, the same value the doors use).
CREATE OR REPLACE FUNCTION public.public_forms_config_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx() ->> 'via', '') <> 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'public_form' THEN
    RAISE EXCEPTION 'public_forms_config_public: the signed public_form job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('enabled', c -> 'enabled', 'honeypot', c -> 'honeypot', 'per_ip_per_hour', c -> 'per_ip_per_hour') FROM (SELECT public.public_forms_config_value() AS c) x);
END
$$;

CREATE OR REPLACE FUNCTION public.public_forms_config_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'public_forms.config';
  RETURN public.public_forms_config_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('public_forms.config'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_public_forms_config(p_enabled boolean, p_honeypot boolean, p_per_form_per_hour integer, p_per_ip_per_hour integer,
  p_max_pending integer, p_max_value_chars integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the public form settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL OR p_honeypot IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether public forms and the trap field are on.'); END IF;
  IF p_per_form_per_hour IS NULL OR p_per_form_per_hour NOT BETWEEN 1 AND 1000 THEN PERFORM public.wfe_err1('/per_form_per_hour', 'invalid', '1 to 1000.'); END IF;
  IF p_per_ip_per_hour IS NULL OR p_per_ip_per_hour NOT BETWEEN 1 AND 1000 THEN PERFORM public.wfe_err1('/per_ip_per_hour', 'invalid', '1 to 1000.'); END IF;
  IF p_max_pending IS NULL OR p_max_pending NOT BETWEEN 1 AND 10000 THEN PERFORM public.wfe_err1('/max_pending', 'invalid', '1 to 10000.'); END IF;
  IF p_max_value_chars IS NULL OR p_max_value_chars NOT BETWEEN 20 AND 2000 THEN PERFORM public.wfe_err1('/max_value_chars', 'invalid', '20 to 2000.'); END IF;
  clean := jsonb_build_object('enabled', p_enabled, 'honeypot', p_honeypot, 'per_form_per_hour', p_per_form_per_hour, 'per_ip_per_hour', p_per_ip_per_hour,
    'max_pending', p_max_pending, 'max_value_chars', p_max_value_chars);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('public_forms.config', '{"enabled": false}'::jsonb, 'I-5 (4243): public intake forms, the switch (off) and the limits. Changed only through admin_set_public_forms_config.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'public_forms.config' FOR UPDATE;
  cur := public.public_forms_config_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.public_forms_config_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the public form settings in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'public_forms.config';
  res := public.public_forms_config_state();
  PERFORM public.log_audit_write('public_forms_config_update', 'setting', 'public_forms.config', before, clean, btrim(p_reason));
  RETURN res;
END $$;

-- The forms, for the Settings screen (System Admin). The link token is never listed: only its hash is stored, so it is shown once, at creation.
CREATE OR REPLACE FUNCTION public.public_forms_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a settings administrator lists the public forms.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'register_key', f.register_key, 'name', f.name, 'fields', f.fields,
      'required', f.required, 'site_id', f.site_id, 'enabled', f.enabled, 'expires_at', f.expires_at, 'max_submissions', f.max_submissions, 'created_at', f.created_at,
      'pending', (SELECT count(*) FROM public.public_form_submissions s WHERE s.form_id = f.id AND s.status = 'pending'),
      'total', (SELECT count(*) FROM public.public_form_submissions s WHERE s.form_id = f.id)) ORDER BY f.created_at DESC) FROM public.public_forms f), '[]'::jsonb);
END $$;

-- The submissions a person may review: an admin sees all, an entry holder of the register in the form's site region sees the ones of those forms.
CREATE OR REPLACE FUNCTION public.public_form_submissions_list(p_status text, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE me uuid := public.app_actor(); adm boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('pending', 'accepted', 'rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'pending, accepted or rejected.')));
  END IF;
  adm := public.app_actor_is_admin('settings', 'edit');
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
      SELECT s.created_at, jsonb_build_object('id', s.id, 'form_id', f.id, 'form_name', f.name, 'register_key', f.register_key, 'status', s.status, 'data', s.data,
          'note', s.note, 'record_id', s.record_id, 'created_at', s.created_at, 'reviewed_at', s.reviewed_at) AS j
        FROM public.public_form_submissions s JOIN public.public_forms f ON f.id = s.form_id
       WHERE (p_status IS NULL OR s.status = p_status)
         AND (adm OR EXISTS (SELECT 1 FROM public.reg_entry_holders(f.register_key, (SELECT region_id FROM public.sites WHERE id = f.site_id)) e WHERE e.user_id = me))
       ORDER BY s.created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 100), 200))) x), '[]'::jsonb);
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
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.public_forms, public.public_form_submissions FROM pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.public_forms, public.public_form_submissions FROM sham_app;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.public_forms, public.public_form_submissions TO pmis_reset_owner;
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
  ALTER FUNCTION public.public_forms_config_value() OWNER TO pmis_definer;
  ALTER FUNCTION public.public_forms_config_public() OWNER TO pmis_definer;
  ALTER FUNCTION public.public_forms_config_state() OWNER TO pmis_definer;
  ALTER FUNCTION public.admin_set_public_forms_config(boolean, boolean, integer, integer, integer, integer, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION public.public_forms_list() OWNER TO pmis_definer;
  ALTER FUNCTION public.public_form_submissions_list(text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.public_form_check_fields(text, jsonb, jsonb), public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text),
    public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text), public.public_form_json(text),
    public.public_form_submit(text, jsonb), public.public_form_review(uuid, text, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.public_form_check_fields(text, jsonb, jsonb), public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text),
    public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text), public.public_form_json(text),
    public.public_form_submit(text, jsonb), public.public_form_review(uuid, text, text, text) TO pmis_definer;
  REVOKE ALL ON FUNCTION public.public_forms_config_value(), public.public_forms_config_public(), public.public_forms_config_state(),
    public.admin_set_public_forms_config(boolean, boolean, integer, integer, integer, integer, text, integer), public.public_forms_list(), public.public_form_submissions_list(text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.public_forms_config_value(), public.public_forms_config_public(), public.public_forms_config_state(),
    public.admin_set_public_forms_config(boolean, boolean, integer, integer, integer, integer, text, integer), public.public_forms_list(), public.public_form_submissions_list(text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.public_forms_config_public(), public.public_forms_config_state(),
      public.admin_set_public_forms_config(boolean, boolean, integer, integer, integer, integer, text, integer), public.public_forms_list(), public.public_form_submissions_list(text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.public_form_create(text, text, jsonb, jsonb, uuid, timestamptz, integer, text),
      public.public_form_update(uuid, text, jsonb, jsonb, uuid, boolean, timestamptz, integer, text), public.public_form_json(text),
      public.public_form_submit(text, jsonb), public.public_form_review(uuid, text, text, text) TO pmis_app;
  END IF;
END $$;
