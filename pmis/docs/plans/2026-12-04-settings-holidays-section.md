# SET-PROP-10: working-calendar table on the Calendar page

Additive, web only. No migration, no contract change, no new table, role, permission key or grant.

## What
- The existing Settings > SLA > Calendar page (`pages/settings/Calendar.tsx`) gains a read-only working-calendar table for the year the page already shows: days, weekend days, holidays on working days and net working days per month, with a totals row.
- Computed in the browser (`monthRows`, exported from `Calendar.tsx`) from the same data the page already reads: the saved weekend days of `useCalendar()` and the holiday dates of `useHolidays(year)`; the page's year select drives the table. A holiday that falls on a weekend day counts once, as a weekend day.
- No new route, section, endpoint or state: the summary lives on the existing carrier and edits stay exactly where they are.

## Not changed
Every holiday, weekend, import, confirm and reminder behaviour of the Calendar page stays exactly as it is. ENG-28 (#2537, `calendar.engine` switch) is independent; the table counts working days in the browser from the same weekend days and holiday dates the `cal_*` engine reads.

## Tests
`pages/settings/holidays.test.ts` (month counts, weekend holiday counted once, leap year) imports `monthRows` from `Calendar.tsx`. Existing settingsMode, settingsRedirects, settingsSearch and i18n tests stay green.
