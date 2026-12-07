-- 8461_contractor_merge_gate (contract 0.15.8461): who may merge duplicate contractors. Depends on 8460 (the contractor merge). Mirror: db/sql/8461_contractor_merge_gate.sql (kept byte-identical).
--
-- The contractor merge of 8460 is unchanged (references repointed in one transaction, aliases follow, the duplicate is hidden with merged_into_party_id, reason required, audited,
-- nothing deleted). Only its door changes, to the same one the site merge uses (3994, DI-5): merge_allowed() is true for the System Admin or a delegate of admin.settings edit for all
-- regions (always, not configurable), or for a holder of templates edit (app_can('templates', 'edit')) while the setting imports.merge.templates_owner is on (default on). The setting
-- is changed in Settings > Imports by System Admin (admin_set_imports_merge, reason, If-Match, audited). No new permission key: the rights are only read. No automatic merge.
-- The four doors of 8460 (contractor_merge_preview, admin_merge_contractors, contractor_merge_pick, contractor_merge_log) are patched in place, once each; each raises when its gate line is gone
-- or appears more than once.
--
-- merge_allowed(), imports_merge_cfg() and the imports.merge setting are defined by 3994 (data intake DI-5, #2159). 3994 runs before this migration. When it has not been applied, the
-- same definitions are created here, byte for byte the same text, so this migration does not depend on the order of the two pull requests; 3994 then replaces them with the same text.

DO $$
BEGIN
  IF to_regprocedure('public.merge_allowed()') IS NULL THEN
    GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
    INSERT INTO settings (key, value, description, updated_at)
    VALUES ('imports.merge', '{"templates_owner": true}'::jsonb, 'DI-5 (3994): whether a holder of templates edit may merge duplicate sites and contractors, besides the System Admin. Changed only through admin_set_imports_merge.', now())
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

    CREATE FUNCTION imports_merge_cfg() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
    DECLARE v jsonb;
    BEGIN
      SELECT s.value INTO v FROM public.settings s WHERE s.key = 'imports.merge';
      IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND jsonb_typeof(v -> 'templates_owner') = 'boolean' THEN RETURN (v ->> 'templates_owner')::boolean; END IF;
      RETURN true;
    END $f$;

    CREATE FUNCTION merge_allowed() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
    BEGIN
      IF public.app_actor() IS NULL THEN RETURN false; END IF;
      IF public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL THEN RETURN true; END IF;
      RETURN public.imports_merge_cfg() AND public.app_can('templates', 'edit');
    END $f$;

    ALTER FUNCTION imports_merge_cfg() OWNER TO pmis_definer;
    ALTER FUNCTION merge_allowed() OWNER TO pmis_definer;
    REVOKE ALL ON FUNCTION imports_merge_cfg(), merge_allowed() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION imports_merge_cfg(), merge_allowed() TO pmis_definer;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      GRANT EXECUTE ON FUNCTION merge_allowed() TO pmis_app;
    END IF;
  END IF;
END $$;

-- The gate: the one line of each door of 8460 that required the System Admin now asks merge_allowed().
DO $$
DECLARE
  f text; def text; hits integer;
  anchor text := 'PERFORM public.calc_require_admin(''admin.settings'', true);';
  repl text := 'IF NOT public.merge_allowed() THEN PERFORM public.wf_err(''action_forbidden'', jsonb_build_object(''detail'', ''Merging contractors needs the System Admin or, when the setting allows it, templates edit.'')); END IF;';
BEGIN
  FOREACH f IN ARRAY ARRAY['contractor_merge_preview(uuid,uuid)', 'admin_merge_contractors(uuid,uuid,text)', 'contractor_merge_pick(text)', 'contractor_merge_log(integer)'] LOOP
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('merge_allowed' IN def) = 0 THEN
      hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
      IF hits <> 1 THEN RAISE EXCEPTION '%: expected one admin gate line to patch, found %', f, hits; END IF;
      EXECUTE replace(def, anchor, repl);
    END IF;
  END LOOP;
END $$;
