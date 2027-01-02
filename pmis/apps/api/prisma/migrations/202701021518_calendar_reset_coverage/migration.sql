-- 202701021518_calendar_reset_coverage: data reset coverage for the calendar sync table of 4252 (calendar_connections).
-- Mirror: db/sql/202701021518_calendar_reset_coverage.sql (kept identical).
-- calendar_connections is KEEP: a person's own connection (encrypted tokens, never read or wiped by the reset).
-- The per-person task links live in the shared sync_links (system 'calendar'), already KEEP with the
-- other integration history (migration 4296); no parallel link table is reset separately.
-- data_reset_plan() is an accumulating function: patched in place and idempotently (0361 pattern), never redefined from an old base.
-- No table and no permission key. The application role gets no access.

DO $$
DECLARE def text; a text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''calendar_connections''' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the master data anchor was not found'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''calendar_connections''');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.calendar_connections TO pmis_reset_owner;
