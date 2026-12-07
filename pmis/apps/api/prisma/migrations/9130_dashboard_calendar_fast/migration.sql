-- 9130: the dashboard calendar is built from one read of the weekend and one holiday join, not one engine call per day.
--
-- dash_build_cal (3150) filled _dcal (every day from 2019-12-31 to 2036-01-01: is_wd and the running working-day count) with one
-- cal_is_workday(day, cal) call per day. Each call read the default calendar and its weekend again (cal_weekend, cal_default) and looked the
-- holiday up on its own: about 11 700 function calls and roughly 0.55 s of the 1.5 s of every dash_overview on 1000 sites. GET /dashboard/export
-- computes dash_overview three times (the view on screen, CW and TE), so it paid that cost three times and sat near the 2 s budget.
--
-- Same result, less work: the weekend array is read once (cal_weekend(cal), the same call the engine makes for that calendar) and the holidays
-- of the calendar are anti-joined, so is_wd is exactly the expression of cal_is_workday for the default calendar: a day is a working day when its
-- day of week is not in the weekend array and the calendar has no holiday on it (a NULL weekend array or a missing default calendar give the same
-- values as before). The rows, columns, index and the running count wd are unchanged. No table, column, setting, permission key, grant or policy
-- is added or changed; CREATE OR REPLACE keeps the owner and the grants of the function.
CREATE OR REPLACE FUNCTION dash_build_cal() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cal uuid := public.cal_default(); we integer[] := public.cal_weekend(cal);
BEGIN
  DROP TABLE IF EXISTS _dcal;
  CREATE TEMP TABLE _dcal ON COMMIT DROP AS
    SELECT x.d, x.is_wd, (count(*) FILTER (WHERE x.is_wd) OVER (ORDER BY x.d))::integer AS wd
    FROM (SELECT g::date AS d,
                 (g::date IS NOT NULL AND NOT (extract(dow FROM g::date)::integer = ANY (we))
                  AND NOT EXISTS (SELECT 1 FROM public.holidays h WHERE h.calendar_id = cal AND h.date = g::date)) AS is_wd
          FROM generate_series(DATE '2019-12-31', DATE '2036-01-01', interval '1 day') g) x;
  CREATE UNIQUE INDEX ON _dcal (d);
END $$;
