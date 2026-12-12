# Settings review item 1: organisation time zone

Status: built in this PR (migration 2773, contract 0.15.2773).

## What it does
Settings > Screens > Regional (admin only) edits the organisation time zone: the existing setting `calc.timezone` (default Africa/Tripoli). It decides today, the business date of a record and the dates the screens show. Saved instants do not move; the day they fall on and how they are shown can change.

## Reuse
- The setting `calc.timezone` already drove `cal_today()`, `cal_local_date()` and every SQL date rule. It had no editor (read-only in GET /settings/registry).
- The notification policy time zone (Settings > Alerts > Policy) and the QC EXIF zone stay as they are; the QC settings page now shows the organisation zone as its EXIF zone instead of a literal.

## Code that stopped using the literal Africa/Tripoli
API: storage jobs, integrity check, EXIF wall clock default, QC settings answer, library approval date, media filter dates, insights day counts (now `cal_local_date`), notification mute-until date. Web: date-time format, today helper, system log stamp, draft bar, calendar confirmation time. The daily job already read the setting.

## Data
No table, no new key. Functions `org_timezone_json()` (any signed-in user) and `admin_save_org_timezone(text,text,integer)` (admin.settings edit, all regions, reason, If-Match, name checked against pg_timezone_names, audit `org_timezone_update`): owner pmis_definer, EXECUTE to pmis_definer and pmis_app. No permission key, no role.

## Not done on purpose
Pending timers set for the old zone fire once at the old time, then use the new zone. A change reaches the API code within 30 seconds.
