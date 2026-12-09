-- 8406_report_tables_force_rls: row security forced on the Report Center door tables (migrations 1839, 1847, 8404 and 8405).
-- Additive and idempotent. report_deliveries, report_delivery_recipients, report_schedules and report_delivery_contacts already have
-- row security ON and one policy for pmis_definer (the owner of the door functions); mail_attachments gets the same definer-only door
-- policy here. FORCE makes the table owner obey the same policies, so only the definer functions reach the rows. No grant, role,
-- permission or visibility change; the doors and their audit lines are untouched.
-- Mirror: apps/api/prisma/migrations/8406_report_tables_force_rls/migration.sql (kept identical).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_delivery_contacts', 'mail_attachments'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF to_regclass('public.mail_attachments') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'mail_attachments' AND policyname = 'mail_attachments_door') THEN
    CREATE POLICY mail_attachments_door ON mail_attachments FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_tables_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_delivery_contacts', 'mail_attachments')),
        'Row security forced on the Report Center door tables (migration 8406). Behaviour unchanged for the doors.');
