-- 8407_mail_attachments_force_rls: the stored mail file table (migration 8405) gets the door policy and forced row security.
-- Additive and idempotent. mail_attachments had row security ON and no policy, so it relied on the owner bypass. This adds one policy for
-- pmis_definer (the owner of the door functions mail_attachment_of and report_company_mail_result) and FORCE, the way 8406 did for the
-- report door tables. Only the definer functions reach the rows. No grant, role, permission or visibility change; the doors are untouched.
-- Data reset: already KEEP and patched in place by 8405 (data_reset_plan, GRANT SELECT, UPDATE to pmis_reset_owner, docs/ops/data-reset.md row).
-- Mirror: db/sql/8407_mail_attachments_force_rls.sql (kept identical).

DO $$
BEGIN
  IF to_regclass('public.mail_attachments') IS NOT NULL THEN
    ALTER TABLE public.mail_attachments ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS mail_attachments_door ON public.mail_attachments;
    CREATE POLICY mail_attachments_door ON public.mail_attachments FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    ALTER TABLE public.mail_attachments FORCE ROW LEVEL SECURITY;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mail_attachments_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('mail_attachments')),
        'Door policy and forced row security on the stored mail file table (migration 8407). Behaviour unchanged for the doors.');
