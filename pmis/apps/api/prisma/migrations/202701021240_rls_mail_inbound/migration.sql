-- 202701021240_rls_mail_inbound (V2-4 / #3054): row-level security on tables that were closed by grants only.
--
-- WHY. These tables are written and read only through SECURITY DEFINER doors (owners sham_definer, pmis_identity_owner
-- and pmis_reset_owner, all BYPASSRLS). They were kept out of check-rls by the allowlist and relied on one REVOKE.
-- app_grants.sql re-runs a blanket GRANT on every deploy, so one missed REVOKE would open them to sham_app.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled and forced, with one definer-only policy (FOR ALL TO sham_definer) and none for sham_app:
--      whatever grant it holds, it sees and writes no row. The BYPASSRLS door owners are unaffected.
--   2. REVOKE ALL on the tables from sham_app and sham_app is repeated here and stays in app_grants.sql.
-- Additive and safe to repeat. Mirror: db/sql/202701021240_rls_mail_inbound.sql (kept identical to prisma/migrations/202701021240_rls_mail_inbound/migration.sql).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_inbound_addresses', 'mail_inbound_messages', 'mail_inbound_attachments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
  END LOOP;
END $$;
