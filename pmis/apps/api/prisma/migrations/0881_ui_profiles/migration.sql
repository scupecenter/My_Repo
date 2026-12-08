-- 0881: Favourite UI profile (save, name, switch and delete, kept per person, with an admin default). Contract 0.15.881.
-- Mirror: db/sql/881_ui_profiles.sql (kept byte-identical).
--
-- WHAT THIS ADDS. A profile is a small named bundle of the person's own display choices (the six comfort switches, the motion choice, the On-Air celebration, card swipes,
-- the menu icons-only and auto-hide choices, and the site screen layout). Nothing here changes data, mail, notifications or any permission.
--   1. user_ui_profiles: the person's own profiles. At most 20 active per person, names unique per person among the active ones, values at most 4 KB, at most one favourite.
--      Hidden, never deleted ("Delete" in the screen archives the row).
--   2. ui_profile_list(), ui_profile_save(name, values, favourite), ui_profile_update(id, name, values, favourite), ui_profile_archive(id): the caller's own only.
--   3. A guarded setting ui.profile_default (like 0829 and 0876): the admin default for the choices a device has not set yet (the six comfort switches already have
--      theirs in 0876). ui_profile_default_state() reads it (everyone signed in), admin_set_ui_profile_default(values, reason, version) writes it (System Admin only,
--      reason, If-Match, audited ui_profile_default_update). The step-up is enforced by the API.
-- New table: RLS (own rows only), KEEP in data_reset_plan() and a pmis_reset_owner grant. Additive.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE user_ui_profiles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  "values"      jsonb NOT NULL CHECK (jsonb_typeof("values") = 'object' AND pg_column_size("values") <= 4096),
  is_favourite  boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_ui_profiles_name_uq ON user_ui_profiles (user_id, lower(btrim(name))) WHERE is_active;
CREATE UNIQUE INDEX user_ui_profiles_fav_uq ON user_ui_profiles (user_id) WHERE is_active AND is_favourite;

ALTER TABLE user_ui_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_ui_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON user_ui_profiles FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON user_ui_profiles FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- The values made safe: only the known keys, booleans for the switches, the listed words for motion and the site layout. A person's profile may hold all twelve keys;
-- the admin default holds the six that are not comfort switches (p_personal = false).
CREATE OR REPLACE FUNCTION ui_profile_values_clean(p jsonb, p_personal boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE k text; o jsonb := '{}'::jsonb; bools text[] := ARRAY['celebrate', 'swipe', 'nav_icons', 'nav_auto'];
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN PERFORM public.sv_fail('validation_failed', 'The values must be an object.'); END IF;
  IF p_personal THEN bools := bools || ARRAY['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'remember_scroll', 'totals_row', 'chart_png']; END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k = ANY (bools) THEN
      IF jsonb_typeof(p -> k) <> 'boolean' THEN PERFORM public.sv_fail('validation_failed', k || ' must be true or false.'); END IF;
    ELSIF k = 'motion' THEN
      IF jsonb_typeof(p -> k) <> 'string' OR (p ->> k) NOT IN ('auto', 'reduced') THEN PERFORM public.sv_fail('validation_failed', 'motion must be auto or reduced.'); END IF;
    ELSIF k = 'site_layout' THEN
      IF jsonb_typeof(p -> k) <> 'string' OR (p ->> k) NOT IN ('list', 'row', 'timeline') THEN PERFORM public.sv_fail('validation_failed', 'site_layout must be list, row or timeline.'); END IF;
    ELSE
      PERFORM public.sv_fail('validation_failed', k || ' is not a profile choice.');
    END IF;
    o := o || jsonb_build_object(k, p -> k);
  END LOOP;
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION ui_profile_json(t public.user_ui_profiles) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'name', t.name, 'values', t."values", 'favourite', t.is_favourite,
    'updated_at', to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
$$;

CREATE OR REPLACE FUNCTION ui_profile_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.ui_profile_json(t) ORDER BY t.is_favourite DESC, lower(t.name)) FROM public.user_ui_profiles t WHERE t.user_id = a AND t.is_active), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION ui_profile_save(p_name text, p_values jsonb, p_favourite boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := btrim(coalesce(p_name, '')); t public.user_ui_profiles%ROWTYPE; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A profile name has 1 to 60 characters.'); END IF;
  v := public.ui_profile_values_clean(p_values, true);
  IF (SELECT count(*) FROM public.user_ui_profiles x WHERE x.user_id = a AND x.is_active) >= 20 THEN PERFORM public.sv_fail('validation_failed', 'At most 20 profiles per person.'); END IF;
  IF EXISTS (SELECT 1 FROM public.user_ui_profiles x WHERE x.user_id = a AND x.is_active AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a profile with this name.'); END IF;
  IF coalesce(p_favourite, false) THEN UPDATE public.user_ui_profiles x SET is_favourite = false, updated_at = now() WHERE x.user_id = a AND x.is_active AND x.is_favourite; END IF;
  INSERT INTO public.user_ui_profiles (user_id, name, "values", is_favourite) VALUES (a, n, v, coalesce(p_favourite, false)) RETURNING * INTO t;
  RETURN public.ui_profile_json(t);
END $$;

CREATE OR REPLACE FUNCTION ui_profile_update(p_id uuid, p_name text, p_values jsonb, p_favourite boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_ui_profiles%ROWTYPE; n text; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.user_ui_profiles x WHERE x.id = p_id AND x.user_id = a AND x.is_active FOR UPDATE;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The profile does not exist.'); END IF;
  n := CASE WHEN p_name IS NULL THEN t.name ELSE btrim(p_name) END;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A profile name has 1 to 60 characters.'); END IF;
  v := CASE WHEN p_values IS NULL THEN t."values" ELSE public.ui_profile_values_clean(p_values, true) END;
  IF EXISTS (SELECT 1 FROM public.user_ui_profiles x WHERE x.user_id = a AND x.is_active AND x.id <> t.id AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a profile with this name.'); END IF;
  IF p_favourite IS TRUE THEN UPDATE public.user_ui_profiles x SET is_favourite = false, updated_at = now() WHERE x.user_id = a AND x.is_active AND x.is_favourite AND x.id <> t.id; END IF;
  UPDATE public.user_ui_profiles x SET name = n, "values" = v, is_favourite = coalesce(p_favourite, x.is_favourite), updated_at = now() WHERE x.id = t.id RETURNING * INTO t;
  RETURN public.ui_profile_json(t);
END $$;

CREATE OR REPLACE FUNCTION ui_profile_archive(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_ui_profiles%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.user_ui_profiles x SET is_active = false, is_favourite = false, updated_at = now() WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The profile does not exist.'); END IF;
  RETURN public.ui_profile_json(t);
END $$;

-- The admin default (guarded setting, the 0829 and 0876 pattern).
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ui.profile_default', '{}'::jsonb, '0881: admin default of the display choices a device has not set. Changed only through admin_set_ui_profile_default.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_ui_profile_default ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_profile_default_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ui_profile_default_delete ON settings;
CREATE TRIGGER b_settings_ui_profile_default BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.profile_default') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_profile_default_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.profile_default' OR NEW.key = 'ui.profile_default') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ui_profile_default_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.profile_default') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION ui_profile_default_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; k text; o jsonb := '{}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'ui.profile_default';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN '{}'::jsonb; END IF;
  FOREACH k IN ARRAY ARRAY['celebrate', 'swipe', 'nav_icons', 'nav_auto'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN o := o || jsonb_build_object(k, v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'motion') = 'string' AND (v ->> 'motion') IN ('auto', 'reduced') THEN o := o || jsonb_build_object('motion', v -> 'motion'); END IF;
  IF jsonb_typeof(v -> 'site_layout') = 'string' AND (v ->> 'site_layout') IN ('list', 'row', 'timeline') THEN o := o || jsonb_build_object('site_layout', v -> 'site_layout'); END IF;
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION ui_profile_default_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ui.profile_default';
  RETURN jsonb_build_object('values', public.ui_profile_default_value()) || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ui.profile_default'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_ui_profile_default(p_values jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the default profile.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' THEN PERFORM public.wfe_err1('/values', 'required', 'Send the choices as an object.'); END IF;
  clean := public.ui_profile_values_clean(p_values, false);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.profile_default', '{}'::jsonb, '0881: admin default of the display choices a device has not set. Changed only through admin_set_ui_profile_default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.profile_default' FOR UPDATE;
  cur := public.ui_profile_default_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.ui_profile_default_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the default profile in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ui.profile_default';
  res := public.ui_profile_default_state();
  PERFORM public.log_audit_write('ui_profile_default_update', 'setting', 'ui.profile_default', before, clean, btrim(p_reason));
  RETURN res;
END $$;

-- Ownership and grants (0166 pattern)
DO $$
DECLARE f text;
BEGIN
  ALTER TABLE user_ui_profiles OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['ui_profile_values_clean(jsonb,boolean)', 'ui_profile_json(public.user_ui_profiles)', 'ui_profile_list()', 'ui_profile_save(text,jsonb,boolean)',
                           'ui_profile_update(uuid,text,jsonb,boolean)', 'ui_profile_archive(uuid)', 'ui_profile_default_value()', 'ui_profile_default_state()',
                           'admin_set_ui_profile_default(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON user_ui_profiles TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_ui_profiles FROM pmis_app;
    GRANT EXECUTE ON FUNCTION ui_profile_list(), ui_profile_save(text, jsonb, boolean), ui_profile_update(uuid, text, jsonb, boolean), ui_profile_archive(uuid),
      ui_profile_default_state(), admin_set_ui_profile_default(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): personal data, KEPT with saved_views. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_ui_profiles''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''user_ui_profiles''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.user_ui_profiles TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_profile_applied', 'workflow', NULL,
        jsonb_build_object('table', 'user_ui_profiles', 'setting', 'ui.profile_default', 'audit', jsonb_build_array('ui_profile_default_update')),
        'Favourite UI profile: personal profiles and an admin default (migration 0881).');
