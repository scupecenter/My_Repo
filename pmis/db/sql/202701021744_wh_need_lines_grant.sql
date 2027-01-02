-- 202701021744_wh_need_lines_grant: sham_app may execute wh_site_need_lines(uuid). Only the grant: no owner change, no table, no new function, no contract change.
-- Mirror: db/sql/202701021744_wh_need_lines_grant.sql (kept identical to prisma/migrations/202701021744_wh_need_lines_grant/migration.sql).
--
-- WarehouseService.demand() (N-101, migration 0851) reads `SELECT * FROM wh_site_need_lines(site)` as sham_app for every site with a planned task,
-- but 052 only granted sham_app the other warehouse doors, so the demand answer was refused (403 action_forbidden) as soon as one site had a planned
-- task. The function is revoked from PUBLIC (kept) and checks the caller's region inside (app_region_check), so the direct grant
-- shows nothing outside the caller's regions.

REVOKE ALL ON FUNCTION public.wh_site_need_lines(uuid) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
  GRANT EXECUTE ON FUNCTION public.wh_site_need_lines(uuid) TO sham_app;
END IF; END $$;
