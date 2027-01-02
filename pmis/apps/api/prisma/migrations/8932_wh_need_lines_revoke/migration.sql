-- 8932_wh_need_lines_revoke: the app roles (sham_app, pmis_app) may no longer execute wh_site_need_lines(uuid) directly
-- (security case P7-12: the direct call is refused). 8851 granted it to pmis_app because WarehouseService.demand() read the
-- function as pmis_app and was refused; demand now reads the same lines through the batch door wh_site_need_lines_batch(uuid[])
-- (8079), which wraps wh_site_need_lines and keeps its region check (app_region_check) for every site. wh_site_dispatch(uuid)
-- stays callable as before. This migration narrows access only: no owner change, no table, no new function, no permission key.
-- Mirror: db/sql/8932_wh_need_lines_revoke.sql (kept identical to prisma/migrations/8932_wh_need_lines_revoke/migration.sql).

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
  REVOKE EXECUTE ON FUNCTION public.wh_site_need_lines(uuid) FROM sham_app, pmis_app;
END IF; END $$;
