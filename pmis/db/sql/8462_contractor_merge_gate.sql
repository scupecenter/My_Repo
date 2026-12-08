-- 8462_contractor_merge_gate (contract 0.15.8462): who may merge duplicate contractors. Depends on 8460 (the contractor merge). Mirror: db/sql/8462_contractor_merge_gate.sql (kept byte-identical).
--
-- The contractor merge of 8460 is unchanged (references repointed in one transaction, aliases follow, the duplicate is hidden with merged_into_party_id, reason required, audited, nothing
-- deleted). Only its door changes. contractor_merge_allowed() is true for the System Admin (or a delegate of admin.settings edit for all regions), always and not configurable, or for a
-- holder of templates edit for all regions (app_can('templates', 'edit') with no region filter) while the setting imports.merge_contractors.templates_owner is on. The setting is OFF by default: until a System Admin turns it on in
-- Settings > Imports, only the System Admin may merge, exactly as before. It is a setting of its own, not the site merge setting imports.merge of 3994 (#2159), so the two doors are
-- switched separately and this migration does not depend on 3994. No new permission key: the rights are only read. No automatic merge.
-- The four doors of 8460 (contractor_merge_preview, admin_merge_contractors, contractor_merge_pick, contractor_merge_log) are patched in place, once each; each raises when its gate line is
-- gone or appears more than once.

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.merge_contractors', '{"templates_owner": false}'::jsonb, 'Whether a holder of templates edit may merge duplicate contractors, besides the System Admin. Off by default. Changed only through admin_set_contractor_merge_access.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_imports_merge_contractors ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_merge_contractors_update ON settings;
DROP TRIGGER IF EXISTS b_settings_imports_merge_contractors_delete ON settings;
CREATE TRIGGER b_settings_imports_merge_contractors BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.merge_contractors') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_merge_contractors_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.merge_contractors' OR NEW.key = 'imports.merge_contractors') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_imports_merge_contractors_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.merge_contractors') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION contractor_merge_cfg() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'imports.merge_contractors';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND jsonb_typeof(v -> 'templates_owner') = 'boolean' THEN RETURN (v ->> 'templates_owner')::boolean; END IF;
  RETURN false;
END $$;

-- True for the System Admin path (settings of 0823), or for a holder of templates edit while the setting is on.
CREATE OR REPLACE FUNCTION contractor_merge_allowed() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL THEN RETURN true; END IF;
  RETURN public.contractor_merge_cfg() AND public.app_can('templates', 'edit') AND public.app_actor_region_filter('templates', 'edit') IS NULL;
END $$;

CREATE OR REPLACE FUNCTION contractor_merge_access_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.merge_contractors';
  RETURN jsonb_build_object('templates_owner', public.contractor_merge_cfg(), 'default', false, 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('imports.merge_contractors'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'can_merge', public.contractor_merge_allowed());
END $$;

CREATE OR REPLACE FUNCTION admin_set_contractor_merge_access(p_templates_owner boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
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
  VALUES ('imports.merge_contractors', '{"templates_owner": false}'::jsonb, 'Whether a holder of templates edit may merge duplicate contractors.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.merge_contractors' FOR UPDATE;
  cur := public.contractor_merge_access_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('templates_owner', p_templates_owner), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.merge_contractors';
  res := public.contractor_merge_access_json();
  PERFORM public.log_audit_write('contractor_merge_access_update', 'setting', 'imports.merge_contractors', jsonb_build_object('templates_owner', cur -> 'templates_owner'),
    jsonb_build_object('templates_owner', res -> 'templates_owner'), btrim(p_reason));
  RETURN res;
END $$;

-- The gate: the one line of each door of 8460 that required the System Admin now asks contractor_merge_allowed().
DO $$
DECLARE
  f text; def text; hits integer;
  anchor text := 'PERFORM public.calc_require_admin(''admin.settings'', true);';
  repl text := 'IF NOT public.contractor_merge_allowed() THEN PERFORM public.wf_err(''action_forbidden'', jsonb_build_object(''detail'', ''Merging contractors needs the System Admin or, when the setting allows it, templates edit.'')); END IF;';
BEGIN
  FOREACH f IN ARRAY ARRAY['contractor_merge_preview(uuid,uuid)', 'admin_merge_contractors(uuid,uuid,text)', 'contractor_merge_pick(text)', 'contractor_merge_log(integer)'] LOOP
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('contractor_merge_allowed' IN def) = 0 THEN
      hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
      IF hits <> 1 THEN RAISE EXCEPTION '%: expected one admin gate line to patch, found %', f, hits; END IF;
      EXECUTE replace(def, anchor, repl);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['contractor_merge_cfg()', 'contractor_merge_allowed()', 'contractor_merge_access_json()', 'admin_set_contractor_merge_access(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION contractor_merge_allowed(), contractor_merge_access_json(), admin_set_contractor_merge_access(boolean,text,integer) TO pmis_app;
  END IF;
END $$;
