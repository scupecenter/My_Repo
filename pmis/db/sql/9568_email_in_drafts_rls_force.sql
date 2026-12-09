-- 9568_email_in_drafts_rls_force (FORCE-RLS remainder for #3600): email_in_drafts (0901_email_in) had row security enabled with no policy and no force. It is now forced, with one definer-only policy: the definer doors (email_in_receive, email_in_draft_review, email_in_drafts) and the reset owner keep their access; whatever grant an app role holds, it sees and writes no row. No access path changes: the owner holds BYPASSRLS.
-- Mirror: db/sql/9568_email_in_drafts_rls_force.sql (kept identical to prisma/migrations/9568_email_in_drafts_rls_force/migration.sql).
ALTER TABLE public.email_in_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON public.email_in_drafts TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true);
