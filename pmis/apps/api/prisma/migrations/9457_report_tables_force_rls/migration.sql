-- 9457_report_tables_force_rls: row security forced on the Report Center door tables (migrations 8401, 8402, 9340, 9456, 9455 and 8405), the
-- application role holds nothing on them, and a contact row written or changed is audited (RPT-16).
-- Additive and idempotent. The five tables already have row security ON and one policy for pmis_definer (the owner of the door
-- functions). FORCE makes the table owner obey the same policies, so only the definer functions reach the rows. report_delivery_contacts
-- and report_shares also lose any right of PUBLIC, sham_app and pmis_app (nothing was granted). report_delivery_contact_audit() logs every contact
-- row queued, skipped or failed with its status before and after. No new permission, role or visibility change; the doors are untouched.
-- Mirror: apps/api/prisma/migrations/9457_report_tables_force_rls/migration.sql (kept identical).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_delivery_contacts', 'report_shares', 'report_designs', 'mail_attachments'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON public.report_delivery_contacts, public.report_shares FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.report_deliveries, public.report_delivery_recipients, public.report_schedules, public.report_delivery_contacts, public.report_shares FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.report_deliveries, public.report_delivery_recipients, public.report_schedules, public.report_delivery_contacts, public.report_shares FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_delivery_contact_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.log_audit_write('report_delivery_contact_' || lower(TG_OP), 'report_delivery', NEW.delivery_id::text,
      CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_object('contact_id', OLD.contact_id, 'status', OLD.status) END,
      jsonb_build_object('contact_id', NEW.contact_id, 'status', NEW.status), NULL);
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION report_delivery_contact_audit() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION report_delivery_contact_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_delivery_contact_audit() TO pmis_definer;

DROP TRIGGER IF EXISTS a_report_delivery_contacts_audit ON report_delivery_contacts;
CREATE TRIGGER a_report_delivery_contacts_audit AFTER INSERT OR UPDATE OF status ON report_delivery_contacts
  FOR EACH ROW EXECUTE FUNCTION report_delivery_contact_audit();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_tables_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('report_deliveries', 'report_delivery_recipients', 'report_schedules', 'report_delivery_contacts', 'report_shares')),
        'Row security forced on the Report Center door tables, least privilege and a contact audit trigger (migration 9457). Behaviour unchanged for the doors.');
