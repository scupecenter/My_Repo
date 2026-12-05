# ML-04: the weather forecast raises an alert for the Daily Plan

Source: deep review area 5, row ML-04 (owner rule: most complete and accurate; new job-gated functions covered by the owner's standing approval relayed by main).

## Problem
The forecast cache (`site_weather`, 2770) and the thresholds (`weather.config`) were read only by the browser (`risksOf`, the chip on a plan row). Nothing on the server used them, so a storm day was seen only by someone who opened the plan.

## Design
- Daily step `weather_risk_alert` in `JobRunsService` (every 6 hours, 4 minutes after start; a repeat the same day adds nothing). Recorded as a `job_runs` row. No new provider, no new table.
- Migration 6207 (owner pmis_definer, REVOKE PUBLIC, EXECUTE pmis_app on `weather_risk_job_sites` and `weather_risk_job_run`): while `weather.config.enabled` is false nothing happens. For today and the next working day, in every region, the sites of the plan (`dp_rows`, live or frozen, not removed) whose cached forecast day crosses a threshold (the rule of `risksOf`: `rain_mm` or a storm; the larger of wind and gust against `wind_kmh`; `tmax` against `heat_c`) produce ONE in-app notification per region and plan date for the entry holders (`dp_holders`, as the 0149 reminder), listing up to 10 site codes with what threatens each, in the user's language, linking to that plan. One audit row `weather_risk_alert_job` (no actor, via job) with plan, site and notification counts.
- The plan flag (ported from the sibling work of PR 3000, adapted): `dp_needs_action` (patched in place from its current definition, so the 1077 blockers stay) gains a top-level `weather` array (live sites of the region whose cached forecast blocks access today or tomorrow, rain or wind, heat alone does not block), read through an internal function `weather_poor_access_days` that only definer functions can call (not granted to pmis_app). The Create-plan dialog shows it as a warning block with the risk chips.
- A plan row is never changed: a person decides to postpone (the reason and remark stay theirs). The row chip in the browser is unchanged.
- The gate answers only in the signed job context `weather_risk_alert` with no signed-in person; an admin, another job and a plain request are refused (`insufficient_privilege`).
- Contract 0.15.6207 (additive, no endpoint change). No permission key, role or grant on existing data.

## Tests
`ml04-weather-risk-alert.test.ts`: refusals, off switch, and the risk rule per threshold (rain, storm, gust, heat, no risk).

## Admin toggle and poor-access notice (restored from PR 3000)
- The scheduler registry row `weather_poor_access` (Settings > Schedules, `job_enabled`, a missing row means on) switches the whole weather alert off; `weather_risk_job_run()` returns 0 while it is off.
- Besides the plan notice per region and plan date, the job keeps the old poor-access notice of PR 3000: one in-app notice (kind `weather_poor_access`, link to the site page) per entry holder, live site and day for rain or wind today or tomorrow. A site already named in the plan notice of that day is skipped, so nobody gets both.

## Schedule
The job runs as a step of the 02:00 (Africa/Tripoli) daily job (`JobsService`), not on its own timer or at start-up. Its count is `weatherAlerts` in the daily job result and `weather_alerts` in the `job_runs` summary.
