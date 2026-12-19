-- 9944_settings_registry_policy_guard (contract 0.15.9944, plan14 / Master decision 430, items 9639/9640):
-- complete the central settings registry declaration.
-- Mirror: db/sql/9944_settings_registry_policy_guard.sql (kept byte-identical).
--
-- Gap closed: settings_registry (9639) + settings engine (9640) declared no disable_effect and no
-- policy_version, and owner_door / screen stayed nullable with NULL seeds from later declarations.
-- This later migration (9944 sorts after 9639/9640 and after the 9653-9943 declarations in
-- lexicographic order; 12xxx would replay before 9639) does not touch the applied 9639/9640 files:
--   1. Adds disable_effect (what switching the setting off does) and policy_version (the version of
--      the declared policy: owner door, screen, disable effect, audit policy).
--   2. Backfills every existing row: owner_door falls back to admin_save_setting (the one write door
--      of 9640), screen falls back to the registry screen /settings/registry (9642 pattern), the
--      disable effect is derived from the key and its registry default, policy_version starts at 1.
--      Stored setting values are never touched; no earlier record is rewritten.
--   3. Enforces completeness: owner_door, screen, disable_effect and policy_version are NOT NULL
--      with non-empty / range checks. A BEFORE INSERT/UPDATE trigger completes NULL declarations
--      from later seed migrations the same way (so no seed breaks), while an explicitly empty
--      declaration is refused by the checks. The guarded writer doors refuse a missing owner door
--      or screen instead of clearing the attribution back to unverified.
--   4. A policy change (owner door, screen, disable effect or audit policy) increments
--      policy_version for the next writes only: earlier audit rows keep their recorded snapshot.
--   5. settings_registry_json() exposes disable_effect and policy_version;
--      settings_registry_completeness_json() also flags rows missing either declaration.
-- No permission, role or grant change beyond the new trigger function (definer-owned like the doors).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.settings_registry
  ADD COLUMN IF NOT EXISTS disable_effect text,
  ADD COLUMN IF NOT EXISTS policy_version integer;

-- Backfill: complete every declaration already registered, from facts already declared.
UPDATE public.settings_registry SET
  owner_door = coalesce(nullif(btrim(owner_door), ''), 'admin_save_setting'),
  screen = coalesce(nullif(btrim(screen), ''), '/settings/registry'),
  disable_effect = coalesce(nullif(btrim(disable_effect), ''),
    'Disabling ' || key || ' stops the ' || group_name || ' behaviour it switches and the registry default ('
    || left(default_value::text, 120) || CASE WHEN length(default_value::text) > 120 THEN '…' ELSE '' END || ') applies again; the stored value is kept, so re-enabling restores it.'),
  policy_version = coalesce(policy_version, 1)
WHERE owner_door IS NULL OR btrim(owner_door) = ''
   OR screen IS NULL OR btrim(screen) = ''
   OR disable_effect IS NULL OR btrim(disable_effect) = ''
   OR policy_version IS NULL;

ALTER TABLE public.settings_registry
  ALTER COLUMN owner_door SET NOT NULL,
  ALTER COLUMN screen SET NOT NULL,
  ALTER COLUMN disable_effect SET NOT NULL,
  ALTER COLUMN policy_version SET NOT NULL,
  ALTER COLUMN policy_version SET DEFAULT 1;

ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_owner_door_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_owner_door_check
  CHECK (owner_door ~ '^[a-z][a-z0-9_]*$');
ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_screen_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_screen_check
  CHECK (screen = 'no screen' OR screen ~ '^/[a-z0-9/_-]+$');
ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_disable_effect_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_disable_effect_check
  CHECK (length(btrim(disable_effect)) BETWEEN 10 AND 500);
ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_policy_version_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_policy_version_check
  CHECK (policy_version >= 1);

COMMENT ON COLUMN public.settings_registry.disable_effect IS '9944: what disabling this setting does (behaviour stopped, registry default applies, stored value kept).';
COMMENT ON COLUMN public.settings_registry.policy_version IS '9944: version of the declared policy (owner door, screen, disable effect, audit policy); a policy change increments it for the next writes only.';
COMMENT ON COLUMN public.settings_registry.owner_door IS '9944: owning write door, always declared (admin_save_setting, the one write door of 9640, when no narrower door owns the key).';
COMMENT ON COLUMN public.settings_registry.screen IS '9944: Settings screen editing the key, always declared (/settings/registry or the literal no screen when no narrower screen edits it).';

-- Complete NULL declarations from later seed migrations the same way as the backfill, and version
-- policy changes: changing owner door, screen, disable effect or audit policy without an explicit
-- policy_version increments it, so only the next writes carry the new policy version. An explicitly
-- empty declaration is not completed here; the checks above refuse it.
CREATE OR REPLACE FUNCTION settings_registry_declaration_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.owner_door IS NULL THEN NEW.owner_door := 'admin_save_setting'; END IF;
  IF NEW.screen IS NULL THEN NEW.screen := '/settings/registry'; END IF;
  IF NEW.disable_effect IS NULL THEN
    NEW.disable_effect := 'Disabling ' || NEW.key || ' stops the ' || NEW.group_name
      || ' behaviour it switches and the registry default (' || left(NEW.default_value::text, 120) || CASE WHEN length(NEW.default_value::text) > 120 THEN '…' ELSE '' END
      || ') applies again; the stored value is kept, so re-enabling restores it.';
  END IF;
  IF NEW.policy_version IS NULL THEN NEW.policy_version := 1; END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.policy_version = OLD.policy_version
     AND (NEW.owner_door IS DISTINCT FROM OLD.owner_door
       OR NEW.screen IS DISTINCT FROM OLD.screen
       OR NEW.disable_effect IS DISTINCT FROM OLD.disable_effect
       OR NEW.audit_policy IS DISTINCT FROM OLD.audit_policy) THEN
    NEW.policy_version := OLD.policy_version + 1;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS settings_registry_declaration_guard ON public.settings_registry;
CREATE TRIGGER settings_registry_declaration_guard
  BEFORE INSERT OR UPDATE ON public.settings_registry
  FOR EACH ROW EXECUTE FUNCTION settings_registry_declaration_guard();

-- Guarded writers refuse an incomplete declaration (9639 doors, same signatures): registering a key
-- now requires its owner door and screen, and an attribution update can no longer clear either back
-- to unverified. The disable effect is derived at registration; a later policy change versions it.
CREATE OR REPLACE FUNCTION admin_register_settings_key(p_key text, p_group text, p_kind text, p_default jsonb, p_owner_door text, p_screen text, p_description text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); group_ text := btrim(coalesce(p_group, ''));
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF key_ = '' OR length(key_) > 128 OR key_ !~ '^[a-z][A-Za-z0-9._-]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'key starts with a lowercase letter, then letters, digits, . - and _, 128 characters at most.')));
  END IF;
  IF group_ = '' OR length(group_) > 30 OR group_ !~ '^[a-z][a-z0-9_]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/group', 'invalid', 'group is lowercase letters, digits and _, 30 characters at most.')));
  END IF;
  IF p_kind NOT IN ('bool', 'int', 'text', 'int_list', 'array', 'object') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'kind is bool, int, text, int_list, array or object.')));
  END IF;
  IF p_default IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default', 'required', 'the default value is required; null is a default.')));
  END IF;
  IF p_owner_door IS NULL OR btrim(p_owner_door) = '' OR length(p_owner_door) > 128 OR p_owner_door !~ '^[a-z][a-z0-9_]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_door', 'required', 'owner_door is required: the owning function, lowercase letters, digits and _.')));
  END IF;
  IF p_screen IS NULL OR btrim(p_screen) = '' OR (p_screen <> 'no screen' AND (length(p_screen) > 128 OR p_screen !~ '^/[a-z0-9/_-]+$')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/screen', 'required', 'screen is required: a Settings route, or the literal no screen.')));
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/description', 'invalid', 'description is 500 characters at most.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.settings_registry WHERE key = key_) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'already_registered', 'this key is already in the catalogue.')));
  END IF;
  INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_by, updated_at, disable_effect, policy_version)
  VALUES (key_, group_, p_kind, p_default, btrim(p_owner_door), btrim(p_screen), p_description, 'registered through the Settings registry', public.app_actor(), clock_timestamp(),
    'Disabling ' || key_ || ' stops the ' || group_ || ' behaviour it switches and the registry default ('
    || left(p_default::text, 120) || CASE WHEN length(p_default::text) > 120 THEN '…' ELSE '' END || ') applies again; the stored value is kept, so re-enabling restores it.', 1);
  PERFORM public.log_audit_write('settings_registry_register', 'setting', key_, NULL,
    jsonb_build_object('key', key_, 'group', group_, 'kind', p_kind, 'default', p_default, 'owner_door', p_owner_door, 'screen', p_screen, 'policy_version', 1), btrim(p_reason));
  RETURN public.settings_registry_json();
END $$;

CREATE OR REPLACE FUNCTION admin_set_settings_registry_entry(p_key text, p_owner_door text, p_screen text, p_description text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); v int; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_owner_door IS NULL OR btrim(p_owner_door) = '' OR length(p_owner_door) > 128 OR p_owner_door !~ '^[a-z][a-z0-9_]*$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_door', 'required', 'owner_door is required and cannot be cleared: the owning function, lowercase letters, digits and _.')));
  END IF;
  IF p_screen IS NULL OR btrim(p_screen) = '' OR (p_screen <> 'no screen' AND (length(p_screen) > 128 OR p_screen !~ '^/[a-z0-9/_-]+$')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/screen', 'required', 'screen is required and cannot be cleared: a Settings route, or the literal no screen.')));
  END IF;
  IF p_description IS NOT NULL AND length(p_description) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/description', 'invalid', 'description is 500 characters at most.')));
  END IF;
  SELECT coalesce(floor(extract(epoch FROM max(updated_at)))::int, 0) INTO v FROM public.settings_registry;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  SELECT jsonb_build_object('owner_door', owner_door, 'screen', screen, 'description', description,
           'disable_effect', disable_effect, 'policy_version', policy_version) INTO before
    FROM public.settings_registry WHERE key = key_;
  IF before IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.settings_registry SET owner_door = btrim(p_owner_door), screen = btrim(p_screen),
    description = p_description, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = key_;
  PERFORM public.log_audit_write('settings_registry_update', 'setting', key_, before,
    jsonb_build_object('owner_door', p_owner_door, 'screen', p_screen, 'description', p_description,
      'policy_version', (SELECT policy_version FROM public.settings_registry WHERE key = key_)), btrim(p_reason));
  RETURN public.settings_registry_json();
END $$;

-- Readers: expose the completed declaration and flag any row still missing part of it. Patched in
-- place over the 9642 definitions so every other field stays exactly as declared there.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.settings_registry_json()'::regprocedure);
  IF position('disable_effect' IN def) = 0 THEN
    IF position('''owner_door'', r.owner_door, ''screen'', r.screen,' IN def) = 0 THEN
      RAISE EXCEPTION 'settings_registry_json: owner/screen anchor was not found';
    END IF;
    def := replace(def, '''owner_door'', r.owner_door, ''screen'', r.screen,',
      '''owner_door'', r.owner_door, ''screen'', r.screen, ''disable_effect'', r.disable_effect, ''policy_version'', r.policy_version,');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.settings_registry_completeness_json()'::regprocedure);
  IF position('rows_missing_disable_effect' IN def) = 0 THEN
    IF position('''rows_missing_screen'', missing_screen,' IN def) = 0 THEN
      RAISE EXCEPTION 'settings_registry_completeness_json: missing_screen anchor was not found';
    END IF;
    def := replace(def, 'WHERE owner_door IS NULL', 'WHERE owner_door IS NULL OR btrim(owner_door) = ''''');
    def := replace(def, 'WHERE screen IS NULL', 'WHERE screen IS NULL OR btrim(screen) = ''''');
    def := replace(def, '''rows_missing_screen'', missing_screen,',
      '''rows_missing_screen'', missing_screen, '
      || '''rows_missing_disable_effect'', (SELECT coalesce(jsonb_agg(key ORDER BY key), ''[]''::jsonb) FROM public.settings_registry WHERE disable_effect IS NULL OR btrim(disable_effect) = ''''), '
      || '''rows_missing_policy_version'', (SELECT coalesce(jsonb_agg(key ORDER BY key), ''[]''::jsonb) FROM public.settings_registry WHERE policy_version IS NULL OR policy_version < 1),');
    def := replace(def, 'AND jsonb_array_length(missing_owner) = 0 AND jsonb_array_length(missing_screen) = 0)',
      'AND jsonb_array_length(missing_owner) = 0 AND jsonb_array_length(missing_screen) = 0 '
      || 'AND NOT EXISTS (SELECT 1 FROM public.settings_registry WHERE disable_effect IS NULL OR btrim(disable_effect) = '''' OR policy_version IS NULL OR policy_version < 1))');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_registry_declaration_guard()',
      'admin_register_settings_key(text,text,text,jsonb,text,text,text,text)',
      'admin_set_settings_registry_entry(text,text,text,text,text,integer)',
      'settings_registry_json()', 'settings_registry_completeness_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') AND f NOT LIKE 'settings_registry_declaration_guard%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_policy_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9944,
          'registered', (SELECT count(*)::int FROM public.settings_registry),
          'incomplete', (SELECT count(*)::int FROM public.settings_registry
            WHERE owner_door IS NULL OR screen IS NULL OR disable_effect IS NULL OR policy_version IS NULL)),
        'The settings registry declaration completed: owner door, screen, disable effect and policy version for every setting (migration 9944, contract 0.15.9944).');
