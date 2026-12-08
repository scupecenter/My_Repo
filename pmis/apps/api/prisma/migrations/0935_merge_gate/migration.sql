-- 0935 (data intake DI-5, merge step, contract 0.15.935): who may merge duplicate sites, and a log of the merges. Depends on 0823 (admin_merge_sites) and 0931 (settings pattern).
--
-- The merge itself is the one of 0823 and stays as it is: nothing is deleted, the duplicate is hidden and points at the site that stays, a reason is required and the audit
-- row holds the counts. What this adds is the door. Before, only a System Admin (or a delegate of admin.settings for all regions) could call it. Now merge_allowed() is true
-- for that same person (always, not configurable) or for a holder of templates edit (app_can('templates', 'edit'), the right of the aliases and the review queue) while the setting
-- imports.merge.templates_owner is on (default off; the right must not be limited to regions). The setting is changed in Settings > Imports by System Admin (settings edit for all regions, a reason, If-Match, audited).
-- No new permission key; the rights are only read. There is no automatic merge: every merge is one call with two chosen sites and a reason.
-- admin_merge_sites is patched in place, once, and raises when its gate line is gone. The preview (site_merge_preview) stays read only.
-- Only sites have a merge step. Contractors and people have none: a person is an account, and a contractor is referenced by many registers, so a merge there needs its own decision.

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.merge', '{"templates_owner": false}'::jsonb, 'DI-5 (0935): whether a holder of templates edit may merge duplicate sites, besides the System Admin. Changed only through admin_set_imports_merge.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_imports_merge ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_merge_update ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_merge_delete ON settings;
CREATE TRIGGER b_settings_imports_merge BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.merge') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_merge_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.merge' OR NEW.key = 'imports.merge') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_merge_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.merge') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION imports_merge_cfg() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'imports.merge';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND jsonb_typeof(v -> 'templates_owner') = 'boolean' THEN RETURN (v ->> 'templates_owner')::boolean; END IF;
  RETURN false;
END $$;

-- True for the System Admin path of 0823, or for a holder of templates edit while the setting is on.
CREATE OR REPLACE FUNCTION merge_allowed() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL THEN RETURN true; END IF;
  RETURN public.imports_merge_cfg() AND public.app_can('templates', 'edit') AND public.app_actor_region_filter('templates', 'edit') IS NULL;
END $$;

CREATE OR REPLACE FUNCTION imports_merge_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.merge';
  RETURN jsonb_build_object('templates_owner', public.imports_merge_cfg(), 'default', false, 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('imports.merge'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'can_merge', public.merge_allowed());
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_merge(p_templates_owner boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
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

-- The log of the merges: who merged which duplicate into which site, and when. The reason and the counts are in the audit row (action site_merge).
CREATE OR REPLACE FUNCTION site_merge_log(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The merge log is for the people who may merge sites.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.merged_at DESC) FROM (
    SELECT d.id AS duplicate_id, d.site_code AS duplicate_code, d.name AS duplicate_name, k.id AS keep_id, k.site_code AS keep_code, k.name AS keep_name,
           d.merged_at, u.display_name AS merged_by
    FROM public.sites d JOIN public.sites k ON k.id = d.merged_into_site_id LEFT JOIN public.users u ON u.id = d.merged_by
    ORDER BY d.merged_at DESC NULLS LAST LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb));
END $$;

-- The gate of the merge: the one line of admin_merge_sites (0823) that required the System Admin now asks merge_allowed().
DO $$
DECLARE def text; anchor text := 'PERFORM public.calc_require_admin(''admin.settings'', true);'; hits int;
BEGIN
  def := pg_get_functiondef('public.admin_merge_sites(uuid,uuid,text,jsonb)'::regprocedure);
  IF position('merge_allowed' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'admin_merge_sites: expected one admin gate line to patch, found %', hits; END IF;
    def := replace(def, anchor, 'IF NOT public.merge_allowed() THEN PERFORM public.wf_err(''action_forbidden'', jsonb_build_object(''detail'', ''Merging sites needs the System Admin or, when the setting allows it, templates edit.'')); END IF;');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imports_merge_cfg()', 'merge_allowed()', 'imports_merge_json()', 'admin_set_imports_merge(boolean,text,integer)', 'site_merge_log(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION merge_allowed(), imports_merge_json(), admin_set_imports_merge(boolean,text,integer), site_merge_log(integer) TO pmis_app;
  END IF;
END $$;
