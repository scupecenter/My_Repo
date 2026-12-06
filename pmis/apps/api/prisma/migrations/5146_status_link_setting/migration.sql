-- 5146 (contract 0.15.5146): the switch `status.site_link` for the links of a weekly status update (LNK-28 follow-up, reconciles gap 28 / PR #2084 onto A1-18 / PR #2976).
-- Mirror: db/sql/5146_status_link_setting.sql (kept identical to prisma/migrations/5146_status_link_setting/migration.sql).
--
-- 5130 (A1-18) owns the columns site_id, task_id, issue_id of status_updates and the validation inside x_status_post / x_status_edit.
-- This migration adds only the off switch on top of it; the 4230 column and its recreated doors are gone (4230 is not applied).
--   1. The guarded setting `status.site_link` ({enabled}) is seeded false and changes only through admin_set_status_site_link (a System Admin or an
--      all-regions delegate of admin.settings, a reason, If-Match, audited as status_site_link_update). The insert, update and delete guards of
--      settings_guarded_keys all cover the key.
--   2. x_status_link_gate(site, task, issue, region) refuses (action_forbidden) a link while the switch is off (clearing a link, all null, is always
--      allowed) and, on a region update, a site of another region (the rule of gap 28).
--   3. x_status_post and x_status_edit are patched in place (anchored, idempotent, from the live pg_get_functiondef text) to call the gate.
--      The switch covers the site; the task and the issue join it in 5147.
-- Additive: one setting, three guards, one gate, two patched doors. No table, no column, no grant on a table, no permission change.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The setting and its guards
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('status.site_link', '{"enabled": false}'::jsonb,
  '5146: the links (site, task, issue) of a weekly status update. Changed only through admin_set_status_site_link.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TRIGGER b_settings_status_site_link_insert BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'status.site_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_status_site_link_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'status.site_link' OR NEW.key = 'status.site_link') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_status_site_link_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'status.site_link') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value, made safe: a missing or mis-shaped row reads as off.
CREATE OR REPLACE FUNCTION status_site_link() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'status.site_link';
  RETURN coalesce(v ->> 'enabled', 'false')::boolean;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

-- The state for the Settings screen: the value, who and when, an ETag version, and whether the caller may change it.
CREATE OR REPLACE FUNCTION status_site_link_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'status.site_link';
  RETURN jsonb_build_object(
    'enabled', public.status_site_link(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('status.site_link'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- The audited write door (the whole value at once, a reason, If-Match).
CREATE OR REPLACE FUNCTION admin_set_status_site_link(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the status-update settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.'))); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('status.site_link', '{"enabled": false}'::jsonb,
    '5146: the links (site, task, issue) of a weekly status update. Changed only through admin_set_status_site_link.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'status.site_link' FOR UPDATE;
  cur := public.status_site_link_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.status_site_link();
  IF before = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the status-update settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'status.site_link';
  PERFORM public.log_audit_write('status_site_link_update', 'setting', 'status.site_link', jsonb_build_object('enabled', before), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.status_site_link_state();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The gate
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION x_status_link_gate(p_site uuid, p_task uuid, p_issue uuid, p_region int DEFAULT NULL) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_region int;
BEGIN
  IF (p_site IS NOT NULL OR p_task IS NOT NULL OR p_issue IS NOT NULL) AND NOT public.status_site_link() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Links on a status update are off (Settings > Weekly status).'));
  END IF;
  -- on a region update the site must be of that region (a site that does not exist or is not visible is reported by the 5130 check)
  IF p_site IS NOT NULL AND p_region IS NOT NULL THEN
    SELECT s.region_id INTO v_region FROM public.sites s WHERE s.id = p_site;
    IF FOUND AND v_region IS DISTINCT FROM p_region THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'invalid', 'The site is not in the region of the update.')));
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The doors call the gate (in-place patch of the 5130 bodies)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE v text; n text;
BEGIN
  v := pg_get_functiondef('public.x_status_post(text,integer,text,text,text,uuid,uuid,uuid)'::regprocedure);
  IF position('x_status_link_gate' IN v) = 0 THEN
    n := replace(v, E'\n  IF jsonb_array_length(errs) > 0 THEN', E'\n  PERFORM public.x_status_link_gate(p_site, NULL, NULL, CASE WHEN p_scope = ''region'' THEN p_region END);\n  IF jsonb_array_length(errs) > 0 THEN');
    IF n = v THEN RAISE EXCEPTION 'x_status_post: patch anchor not found'; END IF;
    EXECUTE n;
  END IF;
  v := pg_get_functiondef('public.x_status_edit(uuid,integer,text,text,boolean,uuid,uuid,uuid)'::regprocedure);
  IF position('x_status_link_gate' IN v) = 0 THEN
    n := replace(v, E'\n  IF p_set_links THEN\n', E'\n  IF p_set_links THEN\n    PERFORM public.x_status_link_gate(p_site, NULL, NULL, CASE WHEN u.scope = ''region'' THEN u.region_id END);\n');
    IF n = v THEN RAISE EXCEPTION 'x_status_edit: patch anchor not found'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'status_site_link()', 'status_site_link_state()', 'admin_set_status_site_link(boolean,text,integer)', 'x_status_link_gate(uuid,uuid,uuid,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['status_site_link_state()', 'admin_set_status_site_link(boolean,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
