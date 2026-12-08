-- 2508_mail_attachments_reset: data reset coverage for mail_attachments, the stored file of a queued report mail that 1114_report_contact_attachments created.
-- Mirror: db/sql/2508_mail_attachments_reset.sql (kept identical).
--
-- Why: the data reset refuses a table without a decision. mail_attachments had none, so the reset raised "tables without a decision: mail_attachments", a run failed and left its request row.
-- The file belongs to a mail of mail_outbox (a log, KEEP in every scope), so it is a log too. data_reset_plan() is an accumulating function: patched in place and idempotently, never redefined from an old base.
-- No table and no policy change. The application role keeps no access to the table. The only grant is the one the reset itself checks for a log table: SELECT and UPDATE for the reset owner role (as 0613 did for outbound_deliveries).

DO $$
DECLARE def text; n2 text := '''mail_outbox'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF to_regclass('public.mail_attachments') IS NOT NULL AND position('''mail_attachments''' IN def) = 0 THEN
    IF position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list was not found'; END IF;
    EXECUTE replace(def, n2, n2 || '''mail_attachments'', ');
  END IF;
END $$;

-- The table comes from 1114 (report contacts, #3265). While that migration is not in the replay the grant is skipped, so the order of merging cannot stop this one.
DO $$ BEGIN
  IF to_regclass('public.mail_attachments') IS NOT NULL THEN GRANT SELECT, UPDATE ON public.mail_attachments TO pmis_reset_owner; END IF;
END $$;
