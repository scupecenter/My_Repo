-- 9179_rls_mail_inbound (V2-4 / #3054): row-level security on tables that were closed by grants only.
--
-- WHY. These tables are written and read only through SECURITY DEFINER doors (owners pmis_definer, pmis_identity_owner
-- and pmis_reset_owner, all BYPASSRLS). They were kept out of check-rls by the allowlist and relied on one REVOKE.
-- app_grants.sql re-runs a blanket GRANT on every deploy, so one missed REVOKE would open them to pmis_app.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled AND forced with the 1406 definer-only form: one policy for pmis_definer
--      and no policy for pmis_app, so whatever grant pmis_app holds it sees and writes no row, and even the
--      table owner goes through the policy. The BYPASSRLS door owners (pmis_definer, pmis_identity_owner,
--      pmis_reset_owner) are unaffected, so the doors work exactly as before (A3 alignment, 2026-12-09).
--   2. REVOKE ALL on the tables from pmis_app is repeated here and stays in app_grants.sql.
-- Additive and safe to repeat. Mirror: db/sql/9179_rls_mail_inbound.sql (kept identical to prisma/migrations/9179_rls_mail_inbound/migration.sql).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_inbound_addresses', 'mail_inbound_messages', 'mail_inbound_attachments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_definer ON public.%I', t, t);
    EXECUTE format('CREATE POLICY %I_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
  END LOOP;
END $$;
