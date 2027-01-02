-- 202701021648_mail_attachments_force_rls: the stored mail file table (migration 8405) and the report delivery contacts table (migration 8404)
-- get the door policy and forced row security.
-- Additive and idempotent. mail_attachments had row security ON and no policy (it relied on the owner bypass); report_delivery_contacts had
-- row security ON and its door policy but no FORCE. Each table now has one policy for sham_definer (the owner of the door functions) and
-- FORCE, the way 8406 did for the other report door tables. Only the definer functions reach the rows. No grant, role, permission or
-- visibility change; the doors are untouched.
-- Data reset: both tables are already KEEP and patched in place by 8404 and 8405 (data_reset_plan, GRANT SELECT, UPDATE to pmis_reset_owner,
-- docs/ops/data-reset.md rows).
-- Mirror: db/sql/202701021648_mail_attachments_force_rls.sql (kept identical).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_attachments', 'report_delivery_contacts'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_door', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)', t || '_door', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mail_attachments_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('mail_attachments', 'report_delivery_contacts')),
        'Door policy and forced row security on the stored mail file table and the report delivery contacts table (migration 8407). Behaviour unchanged for the doors.');
