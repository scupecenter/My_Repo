-- 202701021604_backup_screen_activation (#3898, package 28): backup activation is
-- screen-only. The restore-drill CREATEDB grant is applied by this migration
-- and re-appliable from Settings through backup_drill_grant(); no installer
-- re-run and no server environment variable is part of activation.
-- Mirror: db/sql/202701021604_backup_screen_activation.sql (identical). Additive.

CREATE OR REPLACE FUNCTION public.backup_drill_grant(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r text; granted text[] := '{}';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      BEGIN
        EXECUTE format('ALTER ROLE %I CREATEDB', r);
        granted := granted || r;
      EXCEPTION WHEN insufficient_privilege THEN
        NULL; -- reported by the capability probe; never a half-grant
      END;
    END IF;
  END LOOP;
  PERFORM public.log_audit_write('backup_drill_grant', 'setting', 'backup.activation',
    '{}'::jsonb, jsonb_build_object('granted', granted), btrim(p_reason));
  RETURN jsonb_build_object('granted', granted,
    'label_en', 'Restore drill enabled from Settings',
    'label_ar', 'فُعّل تمرين الاستعادة من الإعدادات');
END
$$;

DO $$
DECLARE r text;
BEGIN
  BEGIN
    EXECUTE 'ALTER FUNCTION public.backup_drill_grant(text) OWNER TO sham_definer';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'backup_drill_grant owner change failed: %', SQLERRM;
  END;
  REVOKE ALL ON FUNCTION public.backup_drill_grant(text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.backup_drill_grant(text) TO sham_app;
  END IF;
  -- Apply now where the migration role may: activation never waits on an installer.
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      BEGIN
        EXECUTE format('ALTER ROLE %I CREATEDB', r);
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    END IF;
  END LOOP;
END $$;
