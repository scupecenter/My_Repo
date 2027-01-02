-- 202701021712_settings_read_regions: L-7, the two settings read doors of 9152 refuse a region-scoped delegate.
-- Mirror: db/sql/202701021712_settings_read_regions.sql (kept byte-identical).
--
-- settings_resolve and settings_scoped_list read system-wide settings (the global layer, the system layer and every project, user and
-- device row). They accepted any caller with admin.settings view or edit, including a delegate whose delegation covers only some regions.
-- Now the caller must also have no region limit for admin.settings view: app_actor_region_filter('admin.settings', 'view') IS NULL
-- (System Admin, or a delegation covering all regions). Only the two function bodies change; owner, grants and execute rights are those of
-- 9152 (CREATE OR REPLACE keeps them). No table, no permission key, no row-level-security change.

CREATE OR REPLACE FUNCTION settings_resolve(p_key text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor_region_filter('admin.settings', 'view') IS NOT NULL THEN
    RAISE EXCEPTION 'settings lists: a delegation limited to some regions cannot read system-wide settings' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_user IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'user' AND scope_user = p_user;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'user'); END IF;
  END IF;
  IF p_device IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'device' AND scope_device = p_device;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'device'); END IF;
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'project' AND scope_project = p_project;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'project'); END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'global'); END IF;
  SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'system';
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'system'); END IF;
  RETURN jsonb_build_object('found', false, 'value', NULL, 'scope', NULL);
END
$$;

CREATE OR REPLACE FUNCTION settings_scoped_list(p_scope text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out_ jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor_region_filter('admin.settings', 'view') IS NOT NULL THEN
    RAISE EXCEPTION 'settings lists: a delegation limited to some regions cannot read system-wide settings' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('scope', 'global', 'items', coalesce(jsonb_agg(jsonb_build_object(
      'key', key, 'value', value, 'updated_at', updated_at,
      'updated_by', updated_by) ORDER BY key), '[]'::jsonb))
    INTO out_ FROM public.settings;
    RETURN out_;
  END IF;
  IF p_scope NOT IN ('system', 'project', 'user', 'device') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'scope is system, global, project, user or device.')));
  END IF;
  SELECT jsonb_build_object('scope', p_scope, 'items', coalesce(jsonb_agg(jsonb_build_object(
    'key', key, 'value', value,
    'scope_project', scope_project, 'scope_user', scope_user, 'scope_device', scope_device,
    'updated_at', updated_at, 'updated_by', updated_by) ORDER BY key), '[]'::jsonb))
  INTO out_ FROM public.settings_scoped
  WHERE scope = p_scope
    AND (p_scope <> 'project' OR scope_project = p_project)
    AND (p_scope <> 'user' OR scope_user = p_user)
    AND (p_scope <> 'device' OR scope_device = p_device);
  RETURN out_;
END
$$;
