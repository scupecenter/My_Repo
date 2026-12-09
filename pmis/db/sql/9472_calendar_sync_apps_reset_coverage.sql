-- 9472_calendar_sync_apps_reset_coverage: data reset coverage for calendar_sync_apps (4259).
-- Mirror: db/sql/9472_calendar_sync_apps_reset_coverage.sql (kept identical to prisma/migrations/9472_calendar_sync_apps_reset_coverage/migration.sql).
-- calendar_sync_apps is KEEP (the OAuth client id and the encrypted client secret of each calendar provider, entered by an administrator; configuration, no site data).
-- data_reset_plan() is an accumulating function: patched in place and idempotently (0361 pattern), next to calendar_connections when 9347 has put it there, else next to
-- contractor_rules. The doc row is in docs/ops/data-reset.md and the application role has no right on the table (app_grants.sql). Same shape as 9350.
-- The reset role gets SELECT and UPDATE only because LOCK ... IN SHARE MODE on a KEEP table needs it (as 9350 does for calendar_oauth_states); the reset never reads or changes the rows.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''calendar_sync_apps''' IN def) = 0 THEN
    IF position('''calendar_connections''' IN def) > 0 THEN
      def := replace(def, '''calendar_connections''', '''calendar_connections'', ''calendar_sync_apps''');
    ELSIF position('''contractor_rules''' IN def) > 0 THEN
      def := replace(def, '''contractor_rules''', '''contractor_rules'', ''calendar_sync_apps''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the master data anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.calendar_sync_apps TO pmis_reset_owner;
