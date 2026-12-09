-- 0972 (R3-9 / E9): "Duplicate" for any register record, with options (number of copies, copy files, copy links, copy to another site).
-- Additive: one setting and two functions. No table, column, permission or stored row changes. The copies themselves are made by the API through the normal create
-- path (reg_save_record), so the rights, the locks, the computed fields, the form logic and the audit of a new record apply to every copy.
-- SETTING. `registers.duplicate` = {"max_copies": 10}: the most copies one action may make. Read by every signed-in user (the dialog), changed in Settings by a System Admin or a
-- `settings` delegate for all regions, with a reason and If-Match, audited.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('registers.duplicate', '{"max_copies": 10}'::jsonb, '0972: the most copies one Duplicate action of a register record may make.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION reg_duplicate_policy_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; m integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'registers.duplicate';
  m := CASE WHEN jsonb_typeof(s.value -> 'max_copies') = 'number' AND (s.value ->> 'max_copies') ~ '^[0-9]{1,3}$' THEN (s.value ->> 'max_copies')::integer ELSE 10 END;
  m := least(greatest(m, 1), 50);
  RETURN jsonb_build_object('max_copies', m, 'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('registers.duplicate'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reg_duplicate_policy(p_max_copies integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_max_copies IS NULL OR p_max_copies < 1 OR p_max_copies > 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_copies', 'invalid', 'A whole number from 1 to 50.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('registers.duplicate', '{"max_copies": 10}'::jsonb, '0972: the most copies one Duplicate action of a register record may make.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'registers.duplicate' FOR UPDATE;
  cur := public.reg_duplicate_policy_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'max_copies')::integer = p_max_copies THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('max_copies', p_max_copies), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'registers.duplicate';
  res := public.reg_duplicate_policy_json();
  PERFORM public.log_audit_write('reg_duplicate_policy_update', 'setting', 'registers.duplicate', jsonb_build_object('max_copies', cur -> 'max_copies'), jsonb_build_object('max_copies', res -> 'max_copies'), btrim(p_reason));
  RETURN res;
END $$;

-- The shared settings_guarded_keys() lets a superuser through (superusers qualify as seeding), which would leave the key unguarded
-- where tests and CI connect as a superuser. This guard is private to this key: seeding may INSERT the seed row, the audited function
-- (SECURITY DEFINER, owned by pmis_definer) may UPDATE it, and nothing else may INSERT, UPDATE or DELETE it.
CREATE OR REPLACE FUNCTION public.reg_duplicate_settings_guard() RETURNS trigger
LANGUAGE plpgsql AS $guard$
BEGIN
  IF TG_OP = 'INSERT' AND public.app_is_seeding() THEN RETURN NEW; END IF;
  IF current_user = 'pmis_definer' THEN RETURN coalesce(NEW, OLD); END IF;
  RAISE EXCEPTION 'permission denied: the setting % changes only through its audited function (migration 0972)', coalesce(NEW.key, OLD.key) USING ERRCODE = 'insufficient_privilege';
END $guard$;

DROP TRIGGER IF EXISTS b_settings_reg_dup ON settings;
DROP TRIGGER IF EXISTS b_settings_reg_dup_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reg_dup_delete ON settings;
CREATE TRIGGER b_settings_reg_dup BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.duplicate') EXECUTE FUNCTION public.reg_duplicate_settings_guard();
CREATE TRIGGER b_settings_reg_dup_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.duplicate' OR NEW.key = 'registers.duplicate') EXECUTE FUNCTION public.reg_duplicate_settings_guard();
CREATE TRIGGER b_settings_reg_dup_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.duplicate') EXECUTE FUNCTION public.reg_duplicate_settings_guard();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_duplicate_policy_json()', 'admin_set_reg_duplicate_policy(integer, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
