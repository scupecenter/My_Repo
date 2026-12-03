-- 4155: dashboard speed, one item (restore of closed #251, which was migration 0176 there). dash_build_tasks creates the temp table
-- _dtask and an index on it but never ANALYZEs it, so the sections that read _dtask are planned without statistics. Adds ANALYZE _dtask
-- after the index (as dash_core already does for _dsite and _dms). The stored text is patched in place (anchor-count verified), so the
-- current body, owner, search_path and grants are kept: no other line changes, no number or behavior change.
DO $$
DECLARE d text; n int;
BEGIN
  d := pg_get_functiondef('public.dash_build_tasks(date, text, boolean)'::regprocedure);
  SELECT count(*) INTO n FROM regexp_matches(d, 'CREATE INDEX ON _dtask \(phase, cls\);', 'g');
  IF n <> 1 THEN RAISE EXCEPTION 'migration 4155: expected 1 _dtask index anchor in dash_build_tasks, found %', n; END IF;
  IF position('ANALYZE _dtask' IN d) > 0 THEN RETURN; END IF;
  d := regexp_replace(d, '(CREATE INDEX ON _dtask \(phase, cls\);)', E'\\1\n  ANALYZE _dtask;   -- 4155: the planner had no statistics for the temp table the dashboard sections read from');
  EXECUTE d;
END $$;
