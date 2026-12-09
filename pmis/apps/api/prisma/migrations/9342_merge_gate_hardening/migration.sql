-- 9342_merge_gate_hardening (contract 0.15.9342): #3463, the site-merge door gets a read gate and step-up.
-- Mirror: db/sql/9342_merge_gate_hardening.sql (kept byte-identical).
-- Depends on 0935 (imports_merge_json / admin_set_imports_merge, replaced here; the admin_merge_sites gate line it patched in is the anchor).
--
-- WHY. GET /settings/imports/merge answered any signed-in session (imports_merge_json only asked for an actor), so
-- the merge switch and who may merge were readable by everyone. Neither the merge nor the setting change asked for
-- step-up, so one stolen session could hide sites for good (a merge is not undone) or open the merge to every
-- templates editor. And pmis_app kept UPDATE on sites.is_active / merged_into_site_id / merged_at / merged_by (fixed
-- in db/sql/app_grants.sql, the deployment file: the merge state changes only through admin_merge_sites, owner
-- pmis_definer).
--
-- WHAT THIS CHANGES. imports_merge_json refuses (action_forbidden) unless the caller may merge, holds templates
-- view (the Imports screens) or settings view. admin_set_imports_merge needs step-up after the admin and reason
-- checks. admin_merge_sites needs step-up too; it is patched in place (the 0935 anchor), idempotent. The two
-- replaced functions keep their verified 0935 bodies otherwise. No table, no data written, no grant change.

-- 1. the read gate ----------------------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION imports_merge_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- 9342 (#3463): the merge switch and who may merge are not for every signed-in session.
  IF NOT public.merge_allowed() AND NOT public.app_can('templates', 'view') AND NOT public.app_actor_is_admin('settings', 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The merge settings are for the Imports screens and the people who may merge sites.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.merge';
  RETURN jsonb_build_object('templates_owner', public.imports_merge_cfg(), 'default', false, 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('imports.merge'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'can_merge', public.merge_allowed());
END $$;

-- 2. step-up on the setting change -------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_set_imports_merge(p_templates_owner boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;   -- 9342 (#3463)
  IF p_templates_owner IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/templates_owner', 'required', 'true or false.'))));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.merge', '{"templates_owner": false}'::jsonb, 'DI-5 (0935): whether a holder of templates edit may merge duplicate sites.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.merge' FOR UPDATE;
  cur := public.imports_merge_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('templates_owner', p_templates_owner), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.merge';
  res := public.imports_merge_json();
  PERFORM public.log_audit_write('imports_merge_update', 'setting', 'imports.merge', jsonb_build_object('templates_owner', cur -> 'templates_owner'),
    jsonb_build_object('templates_owner', res -> 'templates_owner'), btrim(p_reason));
  RETURN res;
END $$;

-- 3. step-up on the merge itself, patched in place (the 0935 gate line is the anchor); idempotent --------------------
DO $$
DECLARE def text; anchor text := 'IF NOT public.merge_allowed() THEN PERFORM public.wf_err(''action_forbidden'', jsonb_build_object(''detail'', ''Merging sites needs the System Admin or, when the setting allows it, templates edit.'')); END IF;'; hits int;
BEGIN
  def := pg_get_functiondef('public.admin_merge_sites(uuid,uuid,text,jsonb)'::regprocedure);
  IF position('step_up_required' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'admin_merge_sites: expected one merge gate line to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || chr(10) || '  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err(''step_up_required''); END IF;   -- 9342 (#3463): a merge is not undone');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION imports_merge_json() OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION admin_set_imports_merge(boolean,text,integer) OWNER TO pmis_definer';
END $$;
