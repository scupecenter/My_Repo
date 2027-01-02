-- 202701021336_force_rls_calendar_sync (V2-5 / #3067): FORCE row-level security on the calendar sync tables.
--
-- WHY. 9177 enabled row-level security on these tables without FORCE. The tables are read and written only through
-- SECURITY DEFINER doors whose owners (sham_definer, pmis_identity_owner, pmis_reset_owner) are BYPASSRLS, so FORCE changes
-- nothing for them. FORCE makes the policy-less closure hold for the table owner too, as on every other closed table.
--
-- WHAT THIS CHANGES. Nothing a person can do changes. Each table is forced only when it exists (to_regclass guard).
-- No policy, grant, role or permission change; the REVOKE lines of 9177 and app_grants.sql stay as they are.
-- Additive and safe to repeat. Mirror: db/sql/202701021336_force_rls_calendar_sync.sql (kept identical to prisma/migrations/202701021336_force_rls_calendar_sync/migration.sql).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_connections', 'calendar_task_links', 'calendar_oauth_states'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;
