-- M6 (2210): click-to-call and the call log, with PBX CDR import.
--
--   * Setting voip.module = {"version": 0, "enabled": false}, guarded like every guarded key; changed only through
--     admin_set_voip_module (System Admin, reason, step-up, If-Match, audit). OFF by default; while off the voip doors
--     refuse (the module state door and the admin doors stay open) and the web section hides itself.
--   * Setting voip.cdr = {"enabled": false, "token_hash": null}: the PBX CDR webhook import. Off by default (webhooks
--     stay off until an admin enables them); the token is a bearer secret the PBX posts, stored as a SHA-256 hex the
--     API computes (the plaintext is shown once at regeneration, never stored). Changed only through admin_set_cdr and
--     admin_regen_cdr_token (System Admin, reason, step-up, audit).
--   * Table call_logs: one row per call (manual entries from the click-to-call page and imported CDR rows), linked to a
--     site and/or a register record, with direction, number, time, duration, outcome and a note. No auto-delete.
--     Dedupe of imported rows on (source, external_id). Row security: the owner reads their own rows; a System Admin
--     reads all rows through the door.
--   * Doors: voip_module_json, admin_set_voip_module, voip_cdr_json, admin_set_cdr, admin_regen_cdr_token,
--     call_logs_json, call_log_save, cdr_import. Writes go through the doors; pmis_app keeps SELECT on the table only.
--   * Data reset: call_logs joins the KEEP list of data_reset_plan (patched in place); a reset of operational data
--     does not touch call logs.
--   * Permission key calls.log: every call-log door requires it (System Admin passes app_can always); no grant is
--     seeded, a System Admin grants it per role in the Matrix (the 0702 notice lists it until then). The admin doors
--     stay System Admin only.

SELECT set_config('app.region_ids', '*', true);

-- 1. the module switch
INSERT INTO settings (key, value, description, updated_at)
VALUES ('voip.module', '{"version": 0, "enabled": false}'::jsonb,
        'VoIP section (2210): click-to-call and the call log, off by default. Changed only through admin_set_voip_module.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_voip_module ON settings;
DROP TRIGGER IF EXISTS b_settings_voip_module_update ON settings;
DROP TRIGGER IF EXISTS b_settings_voip_module_delete ON settings;
CREATE TRIGGER b_settings_voip_module BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'voip.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_voip_module_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'voip.module' OR NEW.key = 'voip.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_voip_module_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'voip.module') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION voip_module_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'voip.module'
$$;

CREATE OR REPLACE FUNCTION voip_module_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'version', coalesce((s.value ->> 'version')::int, 0),
                            'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'voip.module'
$$;

CREATE OR REPLACE FUNCTION admin_set_voip_module(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'voip module: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'voip.module' FOR UPDATE;
  v := coalesce(((SELECT value FROM public.settings WHERE key = 'voip.module') ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(to_jsonb(p_enabled)) IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now()
  WHERE key = 'voip.module';
  PERFORM public.log_audit_write('voip_module_update', 'setting', 'voip.module', jsonb_build_object('enabled', NOT p_enabled), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.voip_module_json();
END $$;

-- 2. the CDR webhook setting
INSERT INTO settings (key, value, description, updated_at)
VALUES ('voip.cdr', '{"version": 0, "enabled": false, "token_hash": null}'::jsonb,
        'VoIP CDR import (2210): the PBX webhook, off by default; token stored as a SHA-256 hex. Changed only through admin_set_cdr and admin_regen_cdr_token.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_voip_cdr ON settings;
DROP TRIGGER IF EXISTS b_settings_voip_cdr_update ON settings;
DROP TRIGGER IF EXISTS b_settings_voip_cdr_delete ON settings;
CREATE TRIGGER b_settings_voip_cdr BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'voip.cdr') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_voip_cdr_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'voip.cdr' OR NEW.key = 'voip.cdr') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_voip_cdr_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'voip.cdr') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION voip_cdr_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'token_set', (s.value ->> 'token_hash') IS NOT NULL,
                            'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'voip.cdr'
$$;

CREATE OR REPLACE FUNCTION admin_set_cdr(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'voip cdr: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'voip.cdr' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'voip.cdr');
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(to_jsonb(p_enabled)) IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  IF p_enabled AND (cur ->> 'token_hash') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'Regenerate the webhook token first.')));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'token_hash', cur -> 'token_hash'),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'voip.cdr';
  PERFORM public.log_audit_write('voip_cdr_update', 'setting', 'voip.cdr', jsonb_build_object('enabled', NOT p_enabled), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.voip_cdr_json();
END $$;

-- The API generates the token and passes its SHA-256 hex; the plaintext never reaches the database.
CREATE OR REPLACE FUNCTION admin_regen_cdr_token(p_token_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'voip cdr: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/token_hash', 'invalid', 'A SHA-256 hex.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'voip.cdr' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'voip.cdr');
  v := coalesce((cur ->> 'version')::int, 0);
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', coalesce((cur ->> 'enabled')::boolean, false), 'token_hash', to_jsonb(p_token_hash)),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'voip.cdr';
  PERFORM public.log_audit_write('voip_cdr_token_regen', 'setting', 'voip.cdr', NULL, jsonb_build_object('token_set', true), btrim(p_reason));
  RETURN public.voip_cdr_json();
END $$;

-- 3. the call log
CREATE TABLE IF NOT EXISTS call_logs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  direction    text NOT NULL CHECK (direction IN ('in', 'out')),
  number       text NOT NULL CHECK (char_length(number) BETWEEN 2 AND 40),
  at           timestamptz NOT NULL DEFAULT now(),
  duration_sec integer NOT NULL DEFAULT 0 CHECK (duration_sec BETWEEN 0 AND 864000),
  outcome      text NOT NULL DEFAULT 'answered' CHECK (outcome IN ('answered', 'missed', 'voicemail', 'busy', 'failed')),
  site_id      uuid REFERENCES sites(id) ON DELETE SET NULL,
  register_key text CHECK (register_key IS NULL OR char_length(register_key) BETWEEN 1 AND 100),
  record_id    text CHECK (record_id IS NULL OR char_length(record_id) BETWEEN 1 AND 100),
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  source       text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'pbx')),
  external_id  text CHECK (external_id IS NULL OR char_length(external_id) BETWEEN 1 AND 200),
  created_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE call_logs IS 'M6 (2210): one row per call (manual from click-to-call, or imported PBX CDR). Linked to a site and/or a register record. No auto-delete; imported rows dedupe on (source, external_id).';
CREATE UNIQUE INDEX IF NOT EXISTS call_logs_source_external ON call_logs (source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS call_logs_user_at ON call_logs (user_id, at DESC);
CREATE INDEX IF NOT EXISTS call_logs_site ON call_logs (site_id) WHERE site_id IS NOT NULL;

ALTER TABLE call_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_owner ON call_logs FOR SELECT USING (app_is_seeding() OR user_id = public.app_actor() OR public.app_actor_is_system_admin());
CREATE POLICY rls_door ON call_logs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION call_logs_json(p_site_id uuid, p_register_key text, p_record_id text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.voip_module_enabled() THEN PERFORM public.wf_err('voip_off'); END IF;
  IF NOT public.app_can('calls.log', 'view') THEN RAISE EXCEPTION 'calls: the call log is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(t)) FROM (
    SELECT c.id, c.user_id, c.direction, c.number, c.at, c.duration_sec, c.outcome, c.site_id, c.register_key, c.record_id, c.note, c.source, c.created_at
    FROM public.call_logs c
    WHERE (public.app_actor_is_system_admin() OR c.user_id = public.app_actor())
      AND (p_site_id IS NULL OR c.site_id = p_site_id)
      AND (p_register_key IS NULL OR c.register_key = p_register_key)
      AND (p_record_id IS NULL OR c.record_id = p_record_id)
    ORDER BY c.at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
  ) t), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION call_log_save(p_direction text, p_number text, p_at timestamptz, p_duration_sec integer, p_outcome text,
                                         p_site_id uuid, p_register_key text, p_record_id text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; rid uuid;
BEGIN
  IF NOT public.voip_module_enabled() THEN PERFORM public.wf_err('voip_off'); END IF;
  IF NOT public.app_can('calls.log', 'view') THEN RAISE EXCEPTION 'calls: the call log is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_direction, '') NOT IN ('in', 'out') THEN errs := errs || public.reg_err_item('/direction', 'invalid', 'in or out.'); END IF;
  IF p_number IS NULL OR char_length(btrim(p_number)) NOT BETWEEN 2 AND 40 THEN errs := errs || public.reg_err_item('/number', 'invalid', 'A phone number of 2 to 40 characters.'); END IF;
  IF p_outcome IS NOT NULL AND p_outcome NOT IN ('answered', 'missed', 'voicemail', 'busy', 'failed') THEN errs := errs || public.reg_err_item('/outcome', 'invalid', 'answered, missed, voicemail, busy or failed.'); END IF;
  IF p_duration_sec IS NOT NULL AND (p_duration_sec < 0 OR p_duration_sec > 864000) THEN errs := errs || public.reg_err_item('/duration_sec', 'invalid', 'Seconds, 0 to 864000.'); END IF;
  IF p_site_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site_id) THEN errs := errs || public.reg_err_item('/site_id', 'not_found', 'Unknown site.'); END IF;
  IF (p_register_key IS NULL) <> (p_record_id IS NULL) THEN errs := errs || public.reg_err_item('/record_id', 'invalid', 'A register link needs both the register key and the record id.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.call_logs (user_id, direction, number, at, duration_sec, outcome, site_id, register_key, record_id, note, source)
  VALUES (public.app_actor(), p_direction, btrim(p_number), coalesce(p_at, now()), coalesce(p_duration_sec, 0), coalesce(p_outcome, 'answered'),
          p_site_id, p_register_key, p_record_id, left(coalesce(p_note, ''), 2000), 'manual')
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('call_log_add', 'call_log', rid::text, NULL, jsonb_build_object('direction', p_direction, 'number', btrim(p_number), 'site_id', p_site_id), NULL);
  RETURN (SELECT row_to_json(c)::jsonb FROM public.call_logs c WHERE c.id = rid);
END $$;

-- The PBX posts its bearer token; the API passes the SHA-256 hex. Inert while voip.cdr is off: refuses cdr_off.
CREATE OR REPLACE FUNCTION cdr_import(p_token_hash text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; r jsonb; n int := 0; d int := 0; errs jsonb := '[]'::jsonb; i int := 0;
  v_dir text; v_num text; v_at timestamptz; v_dur int; v_out text; v_ext text; v_user uuid;
BEGIN
  cur := (SELECT value FROM public.settings WHERE key = 'voip.cdr');
  IF NOT coalesce((cur ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('cdr_off'); END IF;
  IF p_token_hash IS NULL OR (cur ->> 'token_hash') IS NULL OR p_token_hash <> (cur ->> 'token_hash') THEN
    PERFORM public.wf_err('unauthenticated');
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A JSON array of up to 1000 rows.')));
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    v_dir := r ->> 'direction'; v_num := btrim(coalesce(r ->> 'number', '')); v_ext := nullif(btrim(coalesce(r ->> 'external_id', '')), '');
    v_out := coalesce(r ->> 'outcome', 'answered');
    BEGIN v_at := coalesce((r ->> 'at')::timestamptz, now()); EXCEPTION WHEN OTHERS THEN v_at := NULL; END;
    BEGIN v_dur := coalesce((r ->> 'duration_sec')::int, 0); EXCEPTION WHEN OTHERS THEN v_dur := -1; END;
    v_user := NULL;
    IF r ? 'user_id' AND (r ->> 'user_id') ~ '^[0-9a-fA-F-]{36}$' THEN
      v_user := (SELECT u.id FROM public.users u WHERE u.id = (r ->> 'user_id')::uuid);
    END IF;
    IF v_dir NOT IN ('in', 'out') OR char_length(v_num) NOT BETWEEN 2 AND 40 OR v_at IS NULL
       OR v_dur < 0 OR v_dur > 864000 OR v_out NOT IN ('answered', 'missed', 'voicemail', 'busy', 'failed') THEN
      errs := errs || public.reg_err_item('/rows/' || (i - 1), 'invalid', 'direction, number, at, duration_sec or outcome is off.');
      CONTINUE;
    END IF;
    INSERT INTO public.call_logs (user_id, direction, number, at, duration_sec, outcome, site_id, register_key, record_id, note, source, external_id)
    VALUES (v_user, v_dir, v_num, v_at, v_dur, v_out,
            CASE WHEN (r ->> 'site_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.id = (r ->> 'site_id')::uuid) THEN (r ->> 'site_id')::uuid END,
            nullif(btrim(coalesce(r ->> 'register_key', '')), ''), nullif(btrim(coalesce(r ->> 'record_id', '')), ''),
            left(coalesce(r ->> 'note', ''), 2000), 'pbx', v_ext)
    ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO NOTHING;
    IF FOUND THEN n := n + 1; ELSE d := d + 1; END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.log_audit_write('cdr_import', 'setting', 'voip.cdr', NULL, jsonb_build_object('imported', 0, 'refused', jsonb_array_length(errs)), NULL);
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  PERFORM public.log_audit_write('cdr_import', 'setting', 'voip.cdr', NULL, jsonb_build_object('imported', n, 'duplicates', d), NULL);
  RETURN jsonb_build_object('imported', n, 'duplicates', d);
END $$;

-- 4. grants: the door convention, nothing wider
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON call_logs FROM pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON call_logs FROM sham_app;
  END IF;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['voip_module_enabled()', 'voip_module_json()', 'admin_set_voip_module(boolean,text,integer)',
    'voip_cdr_json()', 'admin_set_cdr(boolean,text,integer)', 'admin_regen_cdr_token(text,text)',
    'call_logs_json(uuid,text,text,integer)', 'call_log_save(text,text,timestamptz,integer,text,uuid,text,text,text)', 'cdr_import(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION voip_module_json(), admin_set_voip_module(boolean,text,integer), voip_cdr_json(),
      admin_set_cdr(boolean,text,integer), admin_regen_cdr_token(text,text), call_logs_json(uuid,text,text,integer),
      call_log_save(text,text,timestamptz,integer,text,uuid,text,text,text), cdr_import(text,jsonb) TO pmis_app;
  END IF;
END $$;

-- 5. data reset: the table is kept (a reset of operational data does not touch call logs), patched in place like 1629
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''call_logs''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''call_logs''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.call_logs TO pmis_reset_owner;

-- The screen in the side menu (My Work > Calls): its key in the catalogue that validates a saved menu layout (0081).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('calls', 'work', 6, '2210')
ON CONFLICT (key) DO NOTHING;
