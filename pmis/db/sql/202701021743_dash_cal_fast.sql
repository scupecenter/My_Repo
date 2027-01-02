-- 202701021743_dash_cal_fast: the dashboard calendar build reads the weekend days and the holidays once per call, not once per day.
-- Mirror: db/sql/202701021743_dash_cal_fast.sql (kept identical).
--
-- dash_build_cal() builds the _dcal working-day table for 2019-12-31..2036-01-01 (5,846 days) on every dashboard calculation. 3150 replaced the
-- set-based day flag of 0039 with a cal_is_workday() call once per day, and each of those calls re-reads the weekend days and the default
-- calendar and probes the holidays (11,692 calls, about 540 ms of a 1.5 s dash_overview on CI, measured in the dashboard-perf diagnostic;
-- the export adds the workbook on top, so it lands over the 2 s budget on a slow runner). The weekend days and the calendar are fixed for
-- the call, so they are read once into variables and the day flag is the set-based test again: the same weekend array, the same holidays, so
-- every flag is unchanged (verified row-for-row on all 5,846 days, including a holiday on a workday, a holiday on a weekend day, no default
-- calendar, and a Sunday/Saturday weekend).
--
-- No table, data, grant or permission change. The function is patched by its stored text (as 0959 does), never replaced whole; owner and grants stay.
-- Idempotent: a second run changes nothing. It raises when neither the per-day call it replaces nor the set-based flag is found.
DO $$
DECLARE def text; new_def text;
BEGIN
  def := pg_get_functiondef('public.dash_build_cal()'::regprocedure);
  IF position('public.cal_is_workday(g::date, cal)' IN def) = 0 THEN
    IF position('NOT (extract(dow FROM g)::integer = ANY (we))' IN def) = 0 THEN
      RAISE EXCEPTION 'dash_build_cal: neither the per-day cal_is_workday call nor the set-based flag was found';
    END IF;
    RETURN; -- already patched
  END IF;
  new_def := replace(def, 'DECLARE cal uuid := public.cal_default();',
                         'DECLARE
  cal uuid := public.cal_default();
  we integer[] := public.cal_weekend(cal);');
  new_def := replace(new_def, 'FROM (SELECT g::date AS d, public.cal_is_workday(g::date, cal) AS is_wd',
                         'FROM (SELECT g::date AS d,
                 NOT (extract(dow FROM g)::integer = ANY (we))
                 AND NOT EXISTS (SELECT 1 FROM public.holidays h WHERE h.calendar_id = cal AND h.date = g::date) AS is_wd');
  IF new_def = def THEN RAISE EXCEPTION 'dash_build_cal: the patch changed nothing'; END IF;
  EXECUTE new_def;
END $$;
