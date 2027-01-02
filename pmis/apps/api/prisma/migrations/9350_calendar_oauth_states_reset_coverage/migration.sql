-- 9350_calendar_oauth_states_reset_coverage: data reset coverage for calendar_oauth_states (9162).
-- Mirror: db/sql/9350_calendar_oauth_states_reset_coverage.sql (kept identical).
-- calendar_oauth_states is KEEP (hashes of open connect flows, 10 minutes, single use; the reset never reads or wipes them). data_reset_plan() is an
-- accumulating function: patched in place and idempotently (0361 pattern), next to calendar_connections when 9347 has put it there, else next to contractor_rules.
-- No new table and no permission key. The application role gets no access.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''calendar_oauth_states''' IN def) = 0 THEN
    IF position('''calendar_connections''' IN def) > 0 THEN
      def := replace(def, '''calendar_connections''', '''calendar_connections'', ''calendar_oauth_states''');
    ELSIF position('''contractor_rules''' IN def) > 0 THEN
      def := replace(def, '''contractor_rules''', '''contractor_rules'', ''calendar_oauth_states''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the master data anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.calendar_oauth_states TO pmis_reset_owner;
