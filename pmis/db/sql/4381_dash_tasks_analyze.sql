-- 4381_dash_tasks_analyze: dashboard speed, one item (carry of the uncontained migration of closed #251; same change as #1833 / 1960).
-- Mirror: db/sql/4381_dash_tasks_analyze.sql (kept byte-identical).
-- dash_build_tasks creates the temp table _dtask and an index on it but never ANALYZEs it, so the sections that read _dtask are
-- planned without statistics. This adds ANALYZE _dtask right after the index, as dash_core already does for _dsite and _dms.
-- Guarded string patch of the current definition (the 9371 idiom), idempotent: the body, owner, search_path and grants of the
-- latest definition are preserved exactly, whatever later migrations changed in it; nothing else changes.
DO $$
DECLARE def text;
  old_c text := 'CREATE INDEX ON _dtask (phase, cls);';
  new_c text := 'CREATE INDEX ON _dtask (phase, cls);' || chr(10) || '  ANALYZE _dtask;   -- 4381: the planner had no statistics for the temp table the dashboard sections read from';
BEGIN
  def := pg_get_functiondef('public.dash_build_tasks(date, text, boolean)'::regprocedure);
  IF position('ANALYZE _dtask' IN def) = 0 THEN
    IF position(old_c IN def) = 0 THEN RAISE EXCEPTION 'dash_build_tasks() has no _dtask index to patch'; END IF;
    EXECUTE replace(def, old_c, new_c);
  END IF;
END $$;
