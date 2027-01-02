-- 9471_library_readiness_grant: POST /library/forms/{id}/readiness asks lib_check_generate
-- directly (the same check lib_generate makes, nothing written), but 0151 granted EXECUTE on
-- it only to the definer owner, so every readiness answer was a permission-denied refusal and
-- ready_count was always 0. The function itself checks the signed-in actor, the site region,
-- the trigger task and who may generate, so granting EXECUTE to the application roles opens
-- no data: it is the read-only check door of the readiness screen.
-- Mirror: db/sql/9471_library_readiness_grant.sql (byte-identical).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.lib_check_generate(uuid, uuid, boolean) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.lib_check_generate(uuid, uuid, boolean) TO pmis_app;
  END IF;
END $$;
