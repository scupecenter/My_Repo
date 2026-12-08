-- 9157: ren_sham_roles_settings_scoped (#3490 follow-up to 9152)
--
-- 9152 names the pmis_* roles. After 8853 the pmis_* owners are fresh
-- NOLOGIN aliases and the working roles are the sham_* ones, so on the
-- renamed chain 9152 left its objects with the wrong owners and rights:
--   - the four doors (settings_resolve, settings_scoped_list,
--     admin_save_scoped_setting, admin_delete_scoped_setting) are owned by
--     the pmis_definer alias, not sham_definer;
--   - settings_scoped is granted to the pmis_definer and pmis_reset_owner
--     aliases, so sham_reset_owner has no right on a table the data reset
--     must read (data_reset_plan KEEP list, patched by 9152): every
--     backup, count and dry run of the data-reset flow hits 42501
--     "permission denied for table settings_scoped" (the 8+ CI failures
--     of the settings-data-reset suite);
--   - the settings_scoped_read policy names the aliases.
-- 8856 cannot cover this: it runs before 9152, and REASSIGN OWNED moves
-- ownership only, never grants or policies.
--
-- This migration re-points all three to the sham_* roles, guarded so it
-- is a no-op where the sham_* roles do not exist, and idempotent. The
-- aliases keep nothing directly; whatever they inherit through their
-- sham_* membership is 8853's design, not this table's concern.
-- pmis_app / sham_app are untouched: the app reaches the table only
-- through the doors (9152), and 8853's GRANT pmis_app TO sham_app already
-- flows the EXECUTE right to the login role.

DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    FOREACH f IN ARRAY ARRAY['settings_resolve(text,text,uuid,text)', 'settings_scoped_list(text,text,uuid,text)', 'admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)', 'admin_delete_scoped_setting(text,text,text,uuid,text,text)'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    END LOOP;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings_scoped TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.settings_scoped TO sham_reset_owner;
  END IF;
END $$;

DROP POLICY IF EXISTS settings_scoped_read ON public.settings_scoped;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'CREATE POLICY settings_scoped_read ON settings_scoped FOR SELECT TO sham_definer, sham_reset_owner USING (true)';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'CREATE POLICY settings_scoped_read ON settings_scoped FOR SELECT TO sham_definer USING (true)';
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    REVOKE SELECT, UPDATE ON public.settings_scoped FROM pmis_reset_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    REVOKE ALL ON public.settings_scoped FROM pmis_definer;
  END IF;
END $$;

-- 8903_cpm_settings (merged on main after 8856) names the pmis_definer alias for its two ui_features doors. Re-own them
-- to sham_definer so they run as the working role. Guarded: no-op where the sham_* role or a function is missing.
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
      IF to_regprocedure('public.' || f) IS NOT NULL THEN
        EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
      END IF;
    END LOOP;
  END IF;
END $$;
