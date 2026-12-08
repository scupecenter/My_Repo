-- 9433_project_isolation_setting (Multi Project, the isolation slice): the isolation switch in multi_project.config.
-- Mirror: db/sql/9433_project_isolation_setting.sql (kept identical to prisma/migrations/9433_project_isolation_setting/migration.sql).
-- Adds the boolean key `isolation` (off by default) to the existing Multi Project settings. It is read by app_project_isolation_on()
-- (migration 9432, which fails closed: a present non-boolean value reads as on, here too) and only takes effect while `enabled` is on too. Saving without the key keeps the current value. Changing the value needs a System Admin; a settings delegation can save the other keys but not flip isolation. No grant changes.

CREATE OR REPLACE FUNCTION multi_project_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'multi_project.config';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'picker_after_login', coalesce((v ->> 'picker_after_login')::boolean, false),
    'switcher_visible', coalesce((v ->> 'switcher_visible')::boolean, true),
    'default_project_code', coalesce(v ->> 'default_project_code', 'program'),
    'allow_cross_project_links', coalesce((v ->> 'allow_cross_project_links')::boolean, false),
    'portfolio_readonly', coalesce((v ->> 'portfolio_readonly')::boolean, true),
    'isolation', CASE WHEN NOT (v ? 'isolation') THEN false WHEN jsonb_typeof(v -> 'isolation') = 'boolean' THEN (v ->> 'isolation')::boolean ELSE true END,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_multi_project(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'required', 'A settings object is required.')));
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','picker_after_login','switcher_visible','allow_cross_project_links','portfolio_readonly'] LOOP
    IF jsonb_typeof(p_value -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'required', k || ' (true or false) is required.')));
    END IF;
  END LOOP;
  IF p_value ? 'isolation' AND jsonb_typeof(p_value -> 'isolation') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/isolation', 'required', 'isolation must be true or false.')));
  END IF;
  IF coalesce(p_value ->> 'default_project_code', '') = '' OR NOT EXISTS (
    SELECT 1 FROM public.projects WHERE code = p_value ->> 'default_project_code' AND is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_project_code', 'required', 'An active default project code is required.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('multi_project.config', '{}'::jsonb, 'Multi Project: picker after login, switcher, default project and cross-project rules. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'multi_project.config' FOR UPDATE;
  cur := public.multi_project_json(); v := (cur ->> 'version')::int;
  -- Changing the isolation switch (on or off) is System Admin only. A delegation covering admin.settings can still save the other keys,
  -- but cannot turn the database isolation off (or on): saving the same value, or omitting the key, is allowed.
  IF coalesce((p_value ->> 'isolation')::boolean, (cur ->> 'isolation')::boolean, false) IS DISTINCT FROM (cur ->> 'isolation')::boolean
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'project isolation can only be changed by a System Admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
    'enabled', (p_value ->> 'enabled')::boolean,
    'picker_after_login', (p_value ->> 'picker_after_login')::boolean,
    'switcher_visible', (p_value ->> 'switcher_visible')::boolean,
    'default_project_code', p_value ->> 'default_project_code',
    'allow_cross_project_links', (p_value ->> 'allow_cross_project_links')::boolean,
    'portfolio_readonly', (p_value ->> 'portfolio_readonly')::boolean,
    'isolation', coalesce((p_value ->> 'isolation')::boolean, (cur ->> 'isolation')::boolean, false)),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'multi_project.config';
  after := public.multi_project_json();
  PERFORM public.log_audit_write('multi_project_update', 'setting', 'multi_project.config', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

