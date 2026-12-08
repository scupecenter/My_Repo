-- 8932_wh_need_lines_revoke: pmis_app may no longer execute wh_site_need_lines(uuid) directly (security case P7-12,
-- "only wh_site_dispatch is callable"). 8851 granted it because WarehouseService.demand() read the function as pmis_app
-- and was refused; the service now reads the same lines through wh_site_dispatch(site) -> 'lines', the door 052 intended
-- (wh_site_dispatch checks the caller's regions inside through app_region_check). Narrows access only: no owner change,
-- no table, no new function, no permission key, no contract change.
-- Mirror: db/sql/8932_wh_need_lines_revoke.sql (kept identical to prisma/migrations/8932_wh_need_lines_revoke/migration.sql).

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
  REVOKE EXECUTE ON FUNCTION public.wh_site_need_lines(uuid) FROM sham_app, pmis_app;
END IF; END $$;
