-- 8036_dash_build_cal_inline: dash_build_cal() builds the working-day calendar of the call (one row per day, 2019-12-31 to 2036-01-01, with the
-- running count of working days) on every dash_overview call. Since 3150 the day flag came from cal_is_workday() per day; each of the 5,846 calls
-- re-reads the weekend days and probes the holidays, about 540 ms per calculation on the dashboard-perf data (a third of the whole overview), so
-- GET /dashboard/export — three overviews at once (the view on screen, CW, TE) plus the workbook — ran over its 2 s budget (2,042 ms on #876,
-- 2,082 ms on #3376, every round over). The flag is computed here again from the weekend array and the calendar read once, exactly the expression
-- cal_is_workday() computes on the default calendar (3150's own note: the same weekend array, the same holidays), so every flag is unchanged; the
-- holidays join is one scan, not one probe per day (holidays_calendar_id_date_key is unique on (calendar_id, date), so a day joins at most one
-- holiday). No table, no permission, no API change.
-- Mirror: db/sql/8036_dash_build_cal_inline.sql (kept identical to prisma/migrations/8036_dash_build_cal_inline/migration.sql).

CREATE OR REPLACE FUNCTION dash_build_cal() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE we integer[] := public.cal_weekend(); cal uuid := public.cal_default();
BEGIN
  DROP TABLE IF EXISTS _dcal;
  CREATE TEMP TABLE _dcal ON COMMIT DROP AS
    SELECT x.d, x.is_wd, (count(*) FILTER (WHERE x.is_wd) OVER (ORDER BY x.d))::integer AS wd
    FROM (SELECT g::date AS d,
                 (NOT (extract(dow FROM g)::integer = ANY (we)) AND h.date IS NULL) AS is_wd
          FROM generate_series(DATE '2019-12-31', DATE '2036-01-01', interval '1 day') g
          LEFT JOIN public.holidays h ON h.calendar_id = cal AND h.date = g::date) x;
  CREATE UNIQUE INDEX ON _dcal (d);
END $$;
