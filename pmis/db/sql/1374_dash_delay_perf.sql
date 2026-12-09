-- 1374_dash_delay_perf (contract 0.15.9778): the delay card of the dashboard (dash_sec_delay) stops re-running small lookups once per late day.
-- Mirror: db/sql/1374_dash_delay_perf.sql (kept identical).
--
-- In dash_sec_delay the statement builds one row per late working day of every late task (CTE dy). Three lookups were evaluated again for each of those rows:
--   1. the suspension periods (CTE susp, with a nested min() sub-select per suspension), used once, so PostgreSQL folded it into the per-day test;
--   2. the approved delay periods (CTE eff), whose use inside a per-day sub-select could also be re-planned;
--   3. the proposed delay periods, read from task_delay_periods once per day row.
-- Now susp and eff are MATERIALIZED (computed once per call) and the proposed periods are read once into a small CTE (prop) with the same filter. Only the plan
-- changes, never a value: the same rows, the same tests, the same order. (Measured on 1000 synthetic sites in CI: dash_sec_delay self time about 340 ms per call.)
--
-- No table, data, grant or permission change. The function is patched by its stored text (as 0959 and 1360 do), never replaced whole; owner and grants stay.
-- Idempotent: an already patched text is left alone. It raises when the text has none of the expected anchors.
DO $$
DECLARE def text; new_def text;
BEGIN
  def := pg_get_functiondef('public.dash_sec_delay(date)'::regprocedure);
  IF position('susp AS MATERIALIZED (' IN def) > 0 THEN RETURN; END IF;
  IF position('  ), susp AS (' IN def) = 0 OR position('  ), eff AS (' IN def) = 0 OR position(E'  ), dd AS (\n' IN def) = 0
     OR position('EXISTS (SELECT 1 FROM public.task_delay_periods q WHERE q.task_id = dy.id AND q.voided_at IS NULL AND q.status = ''proposed'' AND dy.d BETWEEN q.from_date AND q.to_date) AS proposed' IN def) = 0 THEN
    RAISE EXCEPTION '1374_dash_delay_perf: dash_sec_delay() text has not the expected shape';
  END IF;
  new_def := replace(def, '  ), susp AS (', '  ), susp AS MATERIALIZED (');
  new_def := replace(new_def, '  ), eff AS (', '  ), eff AS MATERIALIZED (');
  new_def := replace(new_def, E'  ), dd AS (\n',
    E'  ), prop AS MATERIALIZED (\n    SELECT q.task_id, q.from_date, q.to_date FROM public.task_delay_periods q\n    WHERE q.voided_at IS NULL AND q.status = ''proposed'' AND q.task_id IN (SELECT id FROM lt)\n  ), dd AS (\n');
  new_def := replace(new_def, 'EXISTS (SELECT 1 FROM public.task_delay_periods q WHERE q.task_id = dy.id AND q.voided_at IS NULL AND q.status = ''proposed'' AND dy.d BETWEEN q.from_date AND q.to_date) AS proposed',
    'EXISTS (SELECT 1 FROM prop q WHERE q.task_id = dy.id AND dy.d BETWEEN q.from_date AND q.to_date) AS proposed');
  EXECUTE new_def;
END $$;
