-- 202701021314_mail_attachments_force_rls: row security forced on mail_attachments and its one door policy (carried from the 3013 copy of 1114). Additive and idempotent.
-- mail_attachments has no grant for the application role; the definer functions are the only way in. FORCE makes the table owner obey the same policy.
-- No grant, role, permission or visibility change. Needs 1114. Mirror: apps/api/prisma/migrations/202701021314_mail_attachments_force_rls/migration.sql (kept identical).

ALTER TABLE mail_attachments FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'mail_attachments' AND policyname = 'mail_attachments_door') THEN
    CREATE POLICY mail_attachments_door ON mail_attachments FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
