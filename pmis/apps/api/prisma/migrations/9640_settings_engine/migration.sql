-- 9640_settings_engine (contract 0.15.9640): the settings engine over the central registry (9639).
-- Mirror: db/sql/9640_settings_engine.sql (kept byte-identical).
--
-- One declaration per key: settings_registry gains the full declaration every key is declared with exactly once —
-- scopes (the layers the key may be set at), validation (the value rule), editor (control, Settings section, label
-- keys, order), audit_policy (reason / step-up / confirmation), consumers (where the key is used: dashboard, PMO,
-- Report Center, mobile, Connect, web — with the screen to open), sensitive. Defaults stay default_value (9639);
-- kind stays the type. A per-key change contributes its registry row (schema) and its screen only.
--
-- One read door: settings_resolve (9152, replaced in place) is the only resolver — user, device, project, global,
-- system, then the registry default (scope 'default'), so a registered key always resolves and no read site needs
-- its own fallback default.
-- One write door: admin_save_setting / admin_delete_setting write every layer, the global layer (the settings
-- table) included, validating against the registry declaration (registered key, allowed scope, value rule),
-- requiring a reason, honouring If-Match on the target row version, and writing one audit row. The scoped doors
-- of 9152 become wrappers over this door, so there is one write path with one semantics.
-- Generated views: settings_where_used_json() and settings_defaults_json() are generated from the registry —
-- where-used and shipped-default/changed state are never maintained as a second catalogue in code.
-- Search: settings_registry_search(q) matches key, group, description, editor labels and consumers (en/ar).
-- No permission, role or grant change beyond the new functions; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.settings_registry
  ADD COLUMN IF NOT EXISTS scopes text[] NOT NULL DEFAULT ARRAY['system','global'],
  ADD COLUMN IF NOT EXISTS validation jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS editor jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS audit_policy jsonb NOT NULL DEFAULT '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS consumers jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS sensitive boolean NOT NULL DEFAULT false;

ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_scopes_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_scopes_check
  CHECK (scopes <@ ARRAY['system','global','project','user','device'] AND cardinality(scopes) >= 1);
ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_validation_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_validation_check
  CHECK (jsonb_typeof(validation) = 'object' AND jsonb_typeof(editor) = 'object'
     AND jsonb_typeof(audit_policy) = 'object' AND jsonb_typeof(consumers) = 'array');

COMMENT ON COLUMN public.settings_registry.scopes IS '9640: layers this key may be set at (system, global, project, user, device).';
COMMENT ON COLUMN public.settings_registry.validation IS '9640: value rule {enum,min,max,pattern,max_length,required_keys} checked by settings_validate_value.';
COMMENT ON COLUMN public.settings_registry.editor IS '9640: editor declaration {control,section,label_en,label_ar,order}; section is the Settings tab/section.';
COMMENT ON COLUMN public.settings_registry.audit_policy IS '9640: {reason_required,step_up,confirm} enforced by the one write door and its API.';
COMMENT ON COLUMN public.settings_registry.consumers IS '9640: where-used [{surface,route,en,ar}] — dashboard, pmo, report, mobile, connect, web.';
COMMENT ON COLUMN public.settings_registry.sensitive IS '9640: value is masked in catalogue/defaults readers when true.';

-- Backfill the declaration for the seeded keys from the facts already declared (kind, screen, group): every key
-- gets an editor control for its kind, its section from its screen, and a web consumer for its screen. Keys whose
-- screen is unverified keep an empty section until their screen lands; nothing is guessed.
UPDATE public.settings_registry SET
  editor = jsonb_build_object(
    'control', CASE kind WHEN 'bool' THEN 'switch' WHEN 'int' THEN 'number' WHEN 'text' THEN 'text' ELSE 'json' END,
    'section', CASE WHEN screen LIKE '/settings/%' THEN substring(screen FROM 11) ELSE NULL END,
    'label_en', NULL, 'label_ar', NULL, 'order', 0),
  consumers = CASE WHEN screen IS NOT NULL AND screen <> 'no screen'
    THEN jsonb_build_array(jsonb_build_object('surface','web','route',screen,'en',description,'ar',NULL))
    ELSE '[]'::jsonb END
WHERE editor = '{}'::jsonb;

CREATE INDEX IF NOT EXISTS settings_registry_consumers_idx ON public.settings_registry USING gin (consumers);
CREATE INDEX IF NOT EXISTS settings_registry_editor_idx ON public.settings_registry USING gin (editor);

-- The value rule of one registered key: kind first, then the declared validation. Returns NULL when valid, else
-- the field error item the doors raise.
CREATE OR REPLACE FUNCTION settings_validate_value(p_key text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.settings_registry%ROWTYPE; v jsonb; t text;
BEGIN
  SELECT * INTO r FROM public.settings_registry WHERE key = p_key;
  IF NOT FOUND THEN
    RETURN public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.');
  END IF;
  IF p_value IS NULL THEN
    RETURN public.reg_err_item('/value', 'required', 'value is required; delete the row to clear it.');
  END IF;
  t := jsonb_typeof(p_value); v := r.validation;
  IF (r.kind = 'bool' AND t <> 'boolean') OR (r.kind = 'int' AND (t <> 'number' OR p_value::text ~ '\.'))
     OR (r.kind = 'text' AND t <> 'string') OR (r.kind IN ('array','int_list') AND t <> 'array')
     OR (r.kind = 'object' AND t <> 'object') THEN
    RETURN public.reg_err_item('/value', 'invalid_type', 'value must be of kind ' || r.kind || ' as declared in the registry.');
  END IF;
  IF r.kind = 'int_list' AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_value) e WHERE jsonb_typeof(e) <> 'number') THEN
    RETURN public.reg_err_item('/value', 'invalid_type', 'every item must be a number.');
  END IF;
  IF v ? 'enum' AND NOT (v -> 'enum' @> jsonb_build_array(p_value)) THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is not one of the declared choices.');
  END IF;
  IF v ? 'min' AND t = 'number' AND (p_value #>> '{}')::numeric < (v ->> 'min')::numeric THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is below the declared minimum.');
  END IF;
  IF v ? 'max' AND t = 'number' AND (p_value #>> '{}')::numeric > (v ->> 'max')::numeric THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is above the declared maximum.');
  END IF;
  IF v ? 'max_length' AND t = 'string' AND length(p_value #>> '{}') > (v ->> 'max_length')::int THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is longer than the declared maximum length.');
  END IF;
  IF v ? 'pattern' AND t = 'string' AND (p_value #>> '{}') !~ (v ->> 'pattern') THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value does not match the declared pattern.');
  END IF;
  IF v ? 'required_keys' AND t = 'object' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(v -> 'required_keys') k WHERE NOT (p_value ? k)) THEN
    RETURN public.reg_err_item('/value', 'required', 'value is missing a declared required field.');
  END IF;
  RETURN NULL;
END $$;

-- The one read door (9152 replaced in place): user, device, project, global, system, registry default.
CREATE OR REPLACE FUNCTION settings_resolve(p_key text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; reg public.settings_registry%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO reg FROM public.settings_registry WHERE key = p_key;
  IF p_user IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'user' AND scope_user = p_user;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'user', 'registered', reg.key IS NOT NULL); END IF;
  END IF;
  IF p_device IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'device' AND scope_device = p_device;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'device', 'registered', reg.key IS NOT NULL); END IF;
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'project' AND scope_project = p_project;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'project', 'registered', reg.key IS NOT NULL); END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'global', 'registered', reg.key IS NOT NULL); END IF;
  SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'system';
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'system', 'registered', reg.key IS NOT NULL); END IF;
  IF reg.key IS NOT NULL THEN
    RETURN jsonb_build_object('found', true, 'value', reg.default_value, 'scope', 'default', 'registered', true);
  END IF;
  RETURN jsonb_build_object('found', false, 'value', NULL, 'scope', NULL, 'registered', false);
END $$;

-- Shared owner-shape check of the write door (the 9152 rules, once).
CREATE OR REPLACE FUNCTION settings_scope_owner_check(p_scope text, p_project text, p_user uuid, p_device text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_scope NOT IN ('system', 'global', 'project', 'user', 'device') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'scope is system, global, project, user or device.')));
  END IF;
  IF (p_scope IN ('system','global') AND (p_project IS NOT NULL OR p_user IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'project' AND (p_user IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'user' AND (p_project IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'device' AND (p_project IS NOT NULL OR p_user IS NOT NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'a scope takes only its own owner: system and global none, project a project, user a user, device a device.')));
  END IF;
  IF p_scope = 'project' AND (p_project IS NULL OR btrim(p_project) = '' OR length(btrim(p_project)) > 32 OR btrim(p_project) !~ '^[A-Za-z0-9][A-Za-z0-9 _-]*$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project', 'invalid', 'project is a project code, 2 to 32 characters.')));
  END IF;
  IF p_scope = 'user' AND (p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user', 'not_found', 'no user with this id.')));
  END IF;
  IF p_scope = 'device' AND (p_device IS NULL OR btrim(p_device) = '' OR length(btrim(p_device)) > 128) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/device', 'invalid', 'device is a device id, 128 characters at most.')));
  END IF;
END $$;

-- The one write door: every layer, global included. Registered key, allowed scope, declared value rule, reason,
-- If-Match (epoch seconds of the target row; 0 when no row), one audit row `setting_update`.
CREATE OR REPLACE FUNCTION admin_save_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); reg public.settings_registry%ROWTYPE;
        err jsonb; before jsonb; cur_version int; proj text := nullif(btrim(coalesce(p_project, '')), '');
        dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key = key_;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.')));
  END IF;
  IF NOT (p_scope = ANY (reg.scopes)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'this key may not be set at the ' || p_scope || ' layer; its declared scopes are ' || array_to_string(reg.scopes, ', ') || '.')));
  END IF;
  err := public.settings_validate_value(key_, p_value);
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', err));
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('value', value), coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version FROM public.settings WHERE key = key_;
  ELSE
    SELECT jsonb_build_object('value', value), coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version FROM public.settings_scoped
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce(cur_version, 0) THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_scope = 'global' THEN
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES (key_, p_value, reg.description, public.app_actor(), clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  ELSE
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by)
    VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor()) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  PERFORM public.log_audit_write('setting_update', 'setting', key_, before,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', CASE WHEN reg.sensitive THEN '"[masked]"'::jsonb ELSE p_value END),
    btrim(p_reason));
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value,
    'requires_step_up', coalesce((reg.audit_policy ->> 'step_up')::boolean, false),
    'version', floor(extract(epoch FROM clock_timestamp()))::int);
END $$;

-- The one delete door: clearing a layer falls back to the next layer, then the registry default.
CREATE OR REPLACE FUNCTION admin_delete_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb; deleted_ boolean := false;
        proj text := nullif(btrim(coalesce(p_project, '')), ''); dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  IF p_scope = 'global' THEN
    DELETE FROM public.settings WHERE key = key_ RETURNING jsonb_build_object('value', value) INTO before;
  ELSE
    DELETE FROM public.settings_scoped WHERE key = key_ AND scope = p_scope
      AND scope_project IS NOT DISTINCT FROM proj AND scope_user IS NOT DISTINCT FROM p_user
      AND scope_device IS NOT DISTINCT FROM dev
    RETURNING jsonb_build_object('value', value) INTO before;
  END IF;
  deleted_ := FOUND;
  IF deleted_ THEN
    PERFORM public.log_audit_write('setting_delete', 'setting', key_, before, NULL, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'deleted', deleted_);
END $$;

-- The 9152 scoped doors become wrappers over the one write door (same signatures, one semantics; global included
-- through admin_save_setting, so the scoped route no longer refuses the global layer).
CREATE OR REPLACE FUNCTION admin_save_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RETURN public.admin_save_setting(p_key, p_scope, p_project, p_user, p_device, p_value, p_reason, NULL); END $$;
CREATE OR REPLACE FUNCTION admin_delete_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RETURN public.admin_delete_setting(p_key, p_scope, p_project, p_user, p_device, p_reason); END $$;

-- Generated where-used: one entry per declared consumer, from the registry only.
CREATE OR REPLACE FUNCTION settings_where_used_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'key', r.key, 'group', r.group_name, 'section', r.editor ->> 'section', 'screen', r.screen,
      'consumers', r.consumers) ORDER BY r.group_name, r.key)
    FROM public.settings_registry r), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.settings_registry));
END $$;

-- Generated shipped-defaults/changed state: shipped is the registry default (the one declared default), current
-- is the global value in force, changed is their difference; last-change facts come from the audit log. This is
-- the reader the Changed dots consume; no second defaults catalogue exists.
CREATE OR REPLACE FUNCTION settings_defaults_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings defaults: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', r.key, 'group', r.group_name, 'section', r.editor ->> 'section', 'screen', r.screen,
        'shipped', CASE WHEN r.sensitive THEN NULL ELSE r.default_value END,
        'current', CASE WHEN r.sensitive THEN NULL ELSE coalesce(s.value, r.default_value) END,
        'changed', (s.value IS NOT NULL AND s.value IS DISTINCT FROM r.default_value),
        'source', 'registry',
        'changed_at', lat.at, 'changed_by', lat.changed_by, 'changes', coalesce(cnt.n, 0)
      ) ORDER BY r.key)
      FROM public.settings_registry r
      LEFT JOIN public.settings s ON s.key = r.key
      LEFT JOIN LATERAL (SELECT a.at, u.display_name AS changed_by FROM public.audit_log a
          LEFT JOIN public.users u ON u.id = a.actor_id
         WHERE a.entity_type = 'setting' AND a.entity_id = r.key ORDER BY a.id DESC LIMIT 1) lat ON true
      LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM public.audit_log a
         WHERE a.entity_type = 'setting' AND a.entity_id = r.key) cnt ON true), '[]'::jsonb),
    'limits', jsonb_build_object(
      'shipped_source', 'The shipped value is the default declared once in the settings registry.',
      'scoped_and_personal', 'Scoped and personal-appearance settings get no Changed dot; the section comes from the registry editor declaration.'));
END $$;

-- Registry search over key, group, description, editor labels and consumers (en/ar), for settings search on
-- web, mobile and Connect alike.
CREATE OR REPLACE FUNCTION settings_registry_search(p_q text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE q text := '%' || replace(replace(replace(btrim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('key', r.key, 'group', r.group_name, 'kind', r.kind,
      'section', r.editor ->> 'section', 'screen', r.screen, 'description', r.description,
      'consumers', r.consumers) ORDER BY r.group_name, r.key)
    FROM public.settings_registry r
    WHERE btrim(coalesce(p_q, '')) = '' OR r.key ILIKE q OR r.group_name ILIKE q
       OR coalesce(r.description, '') ILIKE q OR coalesce(r.editor ->> 'label_en', '') ILIKE q
       OR coalesce(r.editor ->> 'label_ar', '') ILIKE q OR r.consumers::text ILIKE q), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_validate_value(text,jsonb)', 'settings_resolve(text,text,uuid,text)',
    'settings_scope_owner_check(text,text,uuid,text)',
    'admin_save_setting(text,text,text,uuid,text,jsonb,text,integer)',
    'admin_delete_setting(text,text,text,uuid,text,text)',
    'admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)',
    'admin_delete_scoped_setting(text,text,text,uuid,text,text)',
    'settings_where_used_json()', 'settings_defaults_json()', 'settings_registry_search(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_engine_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9640, 'registry', 'settings_registry'),
        'The settings engine over the central registry (migration 9640, contract 0.15.9640).');
