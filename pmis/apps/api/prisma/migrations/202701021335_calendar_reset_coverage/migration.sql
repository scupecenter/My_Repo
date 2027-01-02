-- 202701021335_calendar_reset_coverage: data reset coverage for the calendar sync tables of 4252 (calendar_connections, calendar_task_links).
-- Mirror: db/sql/202701021335_calendar_reset_coverage.sql (kept identical).
-- calendar_connections is KEEP: a person's own connection (encrypted tokens, never read or wiped by the reset). calendar_task_links is deleted with the sites part, it goes with its task.
-- data_reset_plan() and data_reset_core() are accumulating functions: patched in place and idempotently (0361 pattern), never redefined from an old base.
-- No table and no permission key. The application role gets no access.

DO $$
DECLARE def text; a text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''calendar_connections''' IN def) = 0 THEN
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, a, a || ' (''calendar_task_links'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the master data anchor was not found'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''calendar_connections''');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''calendar_task_links''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ', '''team_scope_checks'', ''comment_mentions'', ''calendar_task_links'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.calendar_connections TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.calendar_task_links TO pmis_reset_owner;
