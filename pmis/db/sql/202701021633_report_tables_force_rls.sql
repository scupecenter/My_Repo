-- 202701021633_report_tables_force_rls: row security forced on the Report Center door tables (migrations 1839, 1847, 1870 and 4121).
-- Additive and idempotent. report_deliveries, report_delivery_recipients, report_schedules, report_designs and mail_attachments already have row security ON and one
-- policy for sham_definer (the owner of the door functions). FORCE makes the table owner obey the same policies, so only the definer
-- functions reach the rows. No grant, role, permission or visibility change; the doors and their audit lines are untouched.
-- Mirror: apps/api/prisma/migrations/202701021633_report_tables_force_rls/migration.sql (kept identical).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_designs', 'mail_attachments'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_tables_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_designs', 'mail_attachments')),
        'Row security forced on the Report Center door tables (migration 5102). Behaviour unchanged for the doors.');
