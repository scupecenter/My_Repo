-- 4270_due_summary_timezone_allowlist: the time zone of the due-date summary is checked against the database's own list before it is stored or used in AT TIME ZONE (audit P-L32).
-- Mirror: apps/api/prisma/migrations/4270_due_summary_timezone_allowlist/migration.sql (kept identical). Needs 4269.
--
-- The free text (1 to 64 characters) went straight into AT TIME ZONE in the hourly job: an unknown name raised an error for the whole job, so one person's bad value stopped every summary.
--   1. due_summary_settings_set (patched in place, anchor checked) accepts only a name that is in pg_timezone_names (exact match), else 'bad time zone' (check_violation, as before). NULL still means Africa/Tripoli.
--   2. due_summary_due (patched in place, anchor checked) uses the stored name only when it is in pg_timezone_names; a value stored earlier that is not falls back to Africa/Tripoli.
-- No table, role, permission key, policy or grant changes.

DO $$
DECLARE def text;
  a text := 'IF p_timezone IS NOT NULL AND (length(p_timezone) < 1 OR length(p_timezone) > 64) THEN RAISE EXCEPTION ''bad time zone'' USING ERRCODE = ''check_violation''; END IF;';
  b text := 'IF p_timezone IS NOT NULL AND (length(p_timezone) < 1 OR length(p_timezone) > 64 OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = p_timezone)) THEN RAISE EXCEPTION ''bad time zone'' USING ERRCODE = ''check_violation''; END IF;';
BEGIN
  def := pg_get_functiondef('public.due_summary_settings_set(boolean,integer,text,text,integer)'::regprocedure);
  IF position('pg_timezone_names' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a, ''))) <> length(a) THEN RAISE EXCEPTION 'due_summary_settings_set: the time zone check must appear exactly once'; END IF;
    EXECUTE replace(def, a, b);
  END IF;
END $$;

DO $$
DECLARE def text;
  a text := 'coalesce(s.timezone, ''Africa/Tripoli'')';
  b text := 'coalesce((SELECT z.name FROM pg_catalog.pg_timezone_names z WHERE z.name = s.timezone), ''Africa/Tripoli'')';
BEGIN
  def := pg_get_functiondef('public.due_summary_due()'::regprocedure);
  IF position('pg_timezone_names' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a, ''))) <> length(a) THEN RAISE EXCEPTION 'due_summary_due: the time zone expression must appear exactly once'; END IF;
    EXECUTE replace(def, a, b);
  END IF;
END $$;
