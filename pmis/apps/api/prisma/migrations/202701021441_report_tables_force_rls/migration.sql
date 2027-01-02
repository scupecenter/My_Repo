-- 202701021441_report_tables_force_rls: row security forced on the Report Center door tables (migrations 8401 to 8405).
-- Additive and idempotent. report_deliveries, report_delivery_recipients and report_schedules already have row security ON and one
-- policy for sham_definer (the owner of the door functions). FORCE makes the table owner obey the same policies, so only the definer
-- functions reach the rows. report_delivery_contacts (8404) already has its definer policy; mail_attachments (8405) had row security on and no policy,
-- so it gets one for sham_definer here before FORCE. No grant, role, permission or visibility change; the doors and their audit lines are untouched.
-- Mirror: apps/api/prisma/migrations/202701021441_report_tables_force_rls/migration.sql (kept identical).

DO $$ BEGIN
  IF to_regclass('public.mail_attachments') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'mail_attachments' AND policyname = 'mail_attachments_door') THEN
    CREATE POLICY mail_attachments_door ON public.mail_attachments FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_tables_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_delivery_contacts', 'mail_attachments')),
        'Row security forced on the Report Center door tables (migration 8406). Behaviour unchanged for the doors.');
