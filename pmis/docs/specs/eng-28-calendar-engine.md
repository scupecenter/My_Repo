# ENG-28: one shared calendar engine (SLA calendars)

Approved by the owner on 2026-12-02.
Migration 3150 (mirror `db/sql/3150_calendar_engine.sql`), contract 0.15.3150. The engine, its switch and its consumers are on main; this carrier holds only the residue (this spec line and a test comment), verified 2026-12-13: `calendar.service.ts` reads/writes the switch through `calendar_engine_json()` / `admin_save_calendar_engine(...)`, and no second working-day engine exists beside the `cal_*` functions.

## Rule
Every working-day count in the system goes through one engine: the `cal_*` functions of migration 0017 on the work calendar (weekend days plus holidays). The switch `calendar.engine` (Settings > Work calendar > Shared calendar engine) is off by default; off, every behaviour is exactly the one before.

## Audit of the current implementations (read only, before any change)
1. The shared engine (0017): `cal_today`, `cal_default`, `cal_weekend`, `cal_weekend_count`, `cal_holiday_count`, `cal_is_workday`, `cal_networkdays`, `cal_workdays_between`, `cal_add_workdays`, and `cal_local_date` (0113). Used by 0018, 0039, 0052, 0074, 0088, 0096, 0116, 0121, 0127, 0128, 0133, 0140, 0145, 0149, 0165, 0166, 0530 and by the API services of sites, delay periods, dashboard extras, task view and insights. Nothing to migrate: they already call it.
2. Copy found: `dash_build_cal` (0039) rebuilt the day flag inline from the weekend array and the holidays. Migrated to `cal_is_workday` (same flags, a pure refactor, no switch needed).
3. Copy found: `notif_policy_tick` (0530) counted the escalation days with `generate_series` and `extract(dow)` against the policy `work_days` array and never took holidays out. Migrated to `notif_escalation_wd`, which counts as before with the switch off and with `cal_workdays_between` on the default calendar with it on.
4. Not calendar math, left as they are: week buckets (status updates 0031, alert rules 0342, issues trend 0869, dashboard snapshot kinds 0046 and 0059, weekly digest 0166, export schedules 0251), personal quiet hours (0583), the week start offset of `CalendarGrid.tsx`.
5. No register computes working days, so no register link or rule change is needed.

## Interface
- Setting `calendar.engine` (guarded setting, three triggers on `settings_guarded_keys`, default false).
- `calendar_engine_on()` boolean; `calendar_engine_json()` returns `enabled`, `version`, `can_edit`.
- `admin_save_calendar_engine(enabled, reason, if_match)`: System Admin or a delegate of `calendars` edit for all regions (`calc_require_admin('calendars', true)`), reason, If-Match, audit `calendar_engine_update` with before and after.
- `notif_escalation_wd(opened, today, work_days)`: the one escalation count.
- HTTP: `GET` and `PUT /settings/calendar/engine` (`CalendarEngine`, `CalendarEngineInput`).

## Behaviour with the switch on
Escalation of the notification policy counts the days after the opening day up to today on the default calendar, holidays taken out, and ignores the policy `work_days` override. The dashboard calendar is read from the same engine. Escalations already sent are not recalculated.

## Access
No new table, RLS, role, permission key or grant beyond EXECUTE on the four new functions. The switch reuses the `calendars` admin door that holidays and weekend days already use. Nothing is widened.

## Tests
`apps/api/test/calendar-engine.test.ts` (own database `TEST_DATABASE_URL_CALE`): default off, 403, 428, 422, 412, 409, audit, escalation count off against on with a holiday, dashboard flags equal the engine. Web: `settingsScreens.test.tsx` (ENG-28).
