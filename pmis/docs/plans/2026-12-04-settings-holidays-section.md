# SET-PROP-10: Holidays section in Settings (working calendar)

Additive, web only. No migration, no contract change, no new table, role, permission key or grant.

## What
- New section `holidays` in the SLA tab, route `/admin/settings/sla/holidays`, after Calendar (`pages/settings/Holidays.tsx`).
- Read only working-calendar summary for a chosen year: days, weekend days, holidays on working days and working days per month, with totals; the year's holiday list (tentative marked); the empty-next-year banner of the calendar page; a button to Calendar for edits.
- Reads only the existing `useHolidays(year)` and `useCalendar()` (GET `/settings/holidays`, `/settings/calendars`), open to every signed-in user like the calendar page itself.

## Not changed
`Calendar.tsx` and every holiday, weekend, import, confirm and reminder behaviour stay exactly as they are, no logic is duplicated: all edits stay on the Calendar page. ENG-28 (#2537, `calendar.engine` switch) is independent; this page counts working days in the browser from the same weekend days and holiday dates the `cal_*` engine reads, and a holiday on a weekend day counts once.

## Tests
`pages/settings/holidays.test.ts` (month counts, weekend holiday counted once, leap year). Existing settingsMode, settingsRedirects, settingsSearch and i18n tests stay green.
