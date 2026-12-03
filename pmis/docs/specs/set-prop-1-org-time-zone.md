# SET-PROP-1: organisation time zone

Status: built in this PR (migration 4873, contract 0.15.4873).

## What it does
Settings > Data > Time zone (administrators only) shows and changes the organisation time zone. The default is the zone the system used before, so nothing shifts until a value is saved.

The zone decides what "today" is and how an hour is read:

| Place | Reads the zone |
| --- | --- |
| SLA ages, effective dates, the calendar and daily plan functions | already read `calc.timezone` (migration 0017 and later); unchanged |
| The hour of the four nightly jobs (Settings > Data > Schedules) | the timers are set again at once on a save |
| Insights day counts, the Library approval date, the log and view date filters, "mute until" date | now call `org_time_zone()` instead of a name in the code |
| The clock of a photo (EXIF has no zone) | `orgTimeZone()` instead of a name in the code |

Not changed on purpose: stored times (they are instants), the per-person notification time zone, and region names.

## Data
The existing setting `calc.timezone` in the `settings` table. No table, no permission key, no role. Functions `org_time_zone()`, `org_time_zone_json()`, `admin_save_org_time_zone(text,text,integer)`: owner pmis_definer, EXECUTE to pmis_definer and pmis_app. A save needs admin.settings edit for all regions, a reason and If-Match, writes one audit row `org_time_zone_update`, and accepts only a name in the database zone list (`pg_timezone_names`). An unknown saved value falls back to the former zone.

## API
`GET` and `PUT /settings/time-zone`. The API holds the zone in a process cache (`orgTimeZone()`), refreshed on start, every 30 seconds and right after a save.

## Screen
One field with the zone list, the current time in the chosen zone as a check, a reason dialog, the unsaved-changes guard. English and Arabic.
