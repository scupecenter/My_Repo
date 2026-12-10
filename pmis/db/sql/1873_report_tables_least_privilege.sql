-- 1873 (RPT-16): least privilege for the two Report Center tables report_delivery_contacts (1871) and report_shares (1872).
-- Additive. No table, column, row or function is removed or renamed; no new permission key, role or access is added.
--   1. Row security is FORCED on both tables (it was only enabled): it now binds the table owner too. The one policy of each table is for
--      pmis_definer (the doors); every other role, the application role included, has no policy and so sees and changes no row. Deny by default.
--      The same FORCE is applied to the other Report Center tables (report_deliveries and report_delivery_recipients of 1839,
--      report_schedules of 1847, report_designs of 1870): each is owned by pmis_definer with a definer door policy, so FORCE changes
--      no read or write path; it binds the owner too.
--   2. Nothing is granted to PUBLIC or to the application role on either table; the doors (SECURITY DEFINER functions) are the only way in.
--      The doors stay as they are: share create, list and revoke are the maker's (an admin reads all); the switches are System Admin only.
--   3. Every contact row written or changed (queued, skipped, failed) is audited with its status before and after (the share rows are
--      audited by report_share_create and report_share_revoke already).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.report_delivery_contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_shares FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_delivery_recipients FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_schedules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_designs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.report_delivery_contacts, public.report_shares FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.report_delivery_contacts, public.report_shares FROM %I', r);
    END IF;
  END LOOP;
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
