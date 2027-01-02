-- 202701021307_report_delivery_fixes: the purge can delete a delivery a schedule points at, and the purge job can call the purge.
-- Mirror: db/sql/202701021307_report_delivery_fixes.sql (kept identical to prisma/migrations/202701021307_report_delivery_fixes/migration.sql). Needs 8402 and 8633.
-- Stacked on the Report Center port (8401 to 8406). Additive: no table, no data written.
--
--   * report_schedules.last_delivery_id had no ON DELETE action, so the purge (8633) could not delete a delivery a schedule points at. It is re-added
--     ON UPDATE CASCADE ON DELETE SET NULL: a removed schedule keeps its runs, a purged delivery clears the pointer.
--   * 8633 granted report_delivery_purge() to sham_definer only, while the daily purge job runs as sham_app, so the purge never ran. It is granted to sham_app
--     (9373 limits the function to the job context).

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.report_schedules'::regclass
             AND conname = 'report_schedules_last_delivery_id_fkey' AND confdeltype <> 'n') THEN
    ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_last_delivery_id_fkey;
    ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_last_delivery_id_fkey
      FOREIGN KEY (last_delivery_id) REFERENCES public.report_deliveries (id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_delivery_purge() TO sham_app;
  END IF;
END $$;
