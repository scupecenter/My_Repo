-- 8632_report_company_prepare_sender: the database checks WHO may name company contacts, not only the API (audit P-L10).
-- Mirror: apps/api/prisma/migrations/8632_report_company_prepare_sender/migration.sql (kept identical). Needs 8627.
--
-- report_company_prepare(uuid[]) is granted to the application role and read the name and address of any saved contact for any signed-in caller while the switch is ON; only the API
-- screened the caller. The right to send is now decided here, once, for every door that names a contact:
--   1. report_company_may_send(): System Admin, or the view and the edit right of Contractors (the same rule the API states). report_company_require_sender() refuses with action_forbidden.
--   2. report_company_prepare is patched in place (anchor checked) to call report_company_require_sender() right after the switch check, so a direct call, a send and a schedule all need it.
-- No table, role, permission key, policy or table grant changes. Existing permissions are only read. The two new functions follow the owner and EXECUTE pattern of the other door functions.

CREATE OR REPLACE FUNCTION report_company_may_send() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction") AND public.app_has_permission(public.app_actor(), 'contractors', 'edit'::"PermissionAction")))
$$;

CREATE OR REPLACE FUNCTION report_company_require_sender() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.report_company_may_send() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a company contact.'));
  END IF;
END $$;

DO $$
DECLARE def text; a text := 'PERFORM public.report_company_require_on();';
BEGIN
  def := pg_get_functiondef('public.report_company_prepare(uuid[])'::regprocedure);
  IF position('report_company_require_sender' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a, ''))) <> length(a) THEN RAISE EXCEPTION 'report_company_prepare: the switch anchor must appear exactly once (8627 first)'; END IF;
    EXECUTE replace(def, a, a || chr(10) || '  PERFORM public.report_company_require_sender();');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_company_may_send()', 'report_company_require_sender()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_company_may_send(), report_company_require_sender() TO pmis_app;
  END IF;
END $$;
