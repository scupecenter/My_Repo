-- 9314_l7_settings_doors_all_regions (L-7 of the 2026-12-08 audit): the read doors of 9152 answered any delegate
-- whose admin.settings right was limited to some regions, and so handed system-wide settings (every scope, including
-- global and system rows) to a region-limited delegate. Both doors now require the admin.settings view (or edit)
-- right to cover ALL regions (app_actor_region_filter IS NULL; a System Admin passes the same way). Nothing else
-- changes: same signatures, same owner and grants (both stay granted to pmis_app through the 9152 block), same
-- answers for an all-region caller. 9152 is applied on main, so it is not edited. Additive and safe to repeat.
-- Mirror: db/sql/9314_l7_settings_doors_all_regions.sql (kept identical to prisma/migrations/9314_l7_settings_doors_all_regions/migration.sql).

CREATE OR REPLACE FUNCTION settings_resolve(p_key text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  -- L-7: a region-limited delegate must not read system-wide settings
  IF NOT ((public.app_actor_is_admin('admin.settings', 'view') AND public.app_actor_region_filter('admin.settings', 'view') IS NULL)
       OR (public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'settings lists: System Admin or an all-regions delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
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
  -- L-7: a region-limited delegate must not read system-wide settings
  IF NOT ((public.app_actor_is_admin('admin.settings', 'view') AND public.app_actor_region_filter('admin.settings', 'view') IS NULL)
       OR (public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'settings lists: System Admin or an all-regions delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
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
