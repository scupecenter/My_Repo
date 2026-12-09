-- 3914_level_resolver_switch (FR-7 phase 4): the setting levels.use_resolver (default off) and the three is-eligible checks that read the people through
-- level_engine_people when it is on. Mirror: db/sql/3914_level_resolver_switch.sql (kept identical to prisma/migrations/3914_level_resolver_switch/migration.sql).
--
-- Behaviour is identical on and off: level_engine_people calls the same wf_eligible, reg_eligible and qc_snag_actors, so turning it on changes nothing about
-- who may act; it only routes the check through the one resolver so it can be compared and, later, replaced in one place. Off by default; turning it
-- off restores the direct calls at once. New setting key: levels.use_resolver. No new table, role or permission key. Setting it needs System Admin and a reason
-- (function admin_set_level_resolver, audited as level_resolver_switch).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('levels.use_resolver', jsonb_build_object('enabled', false), 'FR-7 phase 4: route the is-eligible checks through the one level resolver (same answers, off by default).', clock_timestamp())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION level_use_resolver() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'levels.use_resolver'), false));
END $$;

CREATE OR REPLACE FUNCTION level_resolver_setting_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN jsonb_build_object('enabled', public.level_use_resolver(), 'version', public.settings_etag('levels.use_resolver'));
END $$;

CREATE OR REPLACE FUNCTION admin_set_level_resolver(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur boolean;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'levels.use_resolver' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('levels.use_resolver') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  cur := public.level_use_resolver();
  IF cur = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The setting is already ' || CASE WHEN cur THEN 'on' ELSE 'off' END || '.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'levels.use_resolver';
  PERFORM public.log_audit_write('level_resolver_switch', 'setting', 'levels.use_resolver',
    jsonb_build_object('enabled', cur), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('enabled', p_enabled, 'version', public.settings_etag('levels.use_resolver'));
END $$;

CREATE OR REPLACE FUNCTION wf_is_eligible(p_task uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN public.level_use_resolver()
              THEN EXISTS (SELECT 1 FROM public.level_engine_people('task', p_task, p_kind) e WHERE e.user_id = p_user)
              ELSE EXISTS (SELECT 1 FROM public.wf_eligible(p_task, p_kind) e WHERE e.user_id = p_user) END
$$;

CREATE OR REPLACE FUNCTION reg_is_eligible(p_record uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN public.level_use_resolver()
              THEN EXISTS (SELECT 1 FROM public.level_engine_people('register', p_record, p_kind) e WHERE e.user_id = p_user)
              ELSE EXISTS (SELECT 1 FROM public.reg_eligible(p_record, p_kind) e WHERE e.user_id = p_user) END
$$;

CREATE OR REPLACE FUNCTION qc_snag_is_eligible(p_snag uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN public.level_use_resolver()
              THEN EXISTS (SELECT 1 FROM public.level_engine_people('snag', p_snag, p_kind) e WHERE e.user_id = p_user)
              ELSE EXISTS (SELECT 1 FROM public.qc_snag_actors(p_snag, p_kind) e WHERE e.user_id = p_user) END
$$;

DO $$
BEGIN
  ALTER FUNCTION level_use_resolver() OWNER TO pmis_definer;
  ALTER FUNCTION level_resolver_setting_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_level_resolver(boolean, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION level_use_resolver(), level_resolver_setting_json(), admin_set_level_resolver(boolean, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION level_use_resolver(), level_resolver_setting_json(), admin_set_level_resolver(boolean, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION level_use_resolver(), level_resolver_setting_json(), admin_set_level_resolver(boolean, text, integer) TO pmis_app;
  END IF;
END $$;
