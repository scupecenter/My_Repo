-- 202701021433_report_tables_force_rls: row security forced on the Report Center door tables (migrations 1839 and 1847).
-- Additive and idempotent. report_deliveries, report_delivery_recipients and report_schedules already have row security ON and one
-- policy for sham_definer (the owner of the door functions). FORCE makes the table owner obey the same policies, so only the definer
-- functions reach the rows. No grant, role, permission or visibility change; the doors and their audit lines are untouched.
-- Mirror: apps/api/prisma/migrations/202701021433_report_tables_force_rls/migration.sql (kept identical).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_deliveries', 'report_delivery_recipients', 'report_schedules'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_tables_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('report_deliveries', 'report_delivery_recipients', 'report_schedules')),
        'Row security forced on the Report Center door tables (migration 5102). Behaviour unchanged for the doors.');
