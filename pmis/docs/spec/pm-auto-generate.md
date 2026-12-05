# ENG-4 B and C: recurring Issues records and the optional hourly timer (migration 1455, contract 0.15.1455)

Owner decisions 2026-12-01 (Ahmed's own message 17:15:00, relayed by Main: B = recurring Issues-register records reusing pm-schedules, C = the button plus an optional timer, off by default; owner version of the timer confirmed by Main 17:21:06).

## B: what recurs
Recurring schedules (0261, Settings > Screens > Preventive maintenance) already work for any active register. A schedule for the Issues register creates a DRAFT Issues record, with the field values of the template, when a person presses "Create draft". Nothing new is needed for the button; the Issues register is one of the registers the schedule screen lists.

## C: the optional timer
- System switch `pm.auto` (Settings > Screens > Preventive maintenance), off by default, own save with reason, If-Match and audit `pm_auto_update`. Functions `pm_auto_json()` and `admin_save_pm_auto()`.
- Each schedule gets an optional `owner_id` (an active person, picked in the schedule row, with a hover hint). No owner: the timer never runs that schedule.
- While the switch is on, an hourly API job takes each active schedule that is due and has an owner, opens a transaction as the owner (via = job, no session), and saves the draft through the register's own save function. The register's rights, region rules and field rules are derived for the owner exactly as for the owner's own request. The next due date moves on (one draft per run, never a backlog).
- If the owner may not create there (right lost, wrong region, site rule), nothing is created. The schedule records `last_skipped_at`, the row shows it, audit `pm_schedule_skipped`. It never falls back to another person or to an administrator.
- Drafts only. The timer approves nothing and sends nothing.

## Rules
No new table, right, policy or role. `pmis_app` executes only the two new functions. `admin_save_pm_schedules` is patched in place to accept and check `owner_id`; `pm_schedule_mark_generated` is replaced in place (same signature) so a NULL record marks a skipped run.

## Rollout
Applies to every register that has a schedule once a System Admin turns the switch on and gives a schedule an owner. Does not apply to schedules without an owner, to schedules switched off, or to the button, which works as before. Off by default; nothing changes until the switch is turned on.

## Follow-ups (approved with the 30-item list, Ahmed 17:58:01)
- Placeholders: text values of a schedule's template may use `{site}` (site code), `{date}` (the day the draft is made) and `{owner}` (the person it is made as). Filled in the button path and in the timer path by one function (`fillTemplate`); a value with no placeholder is untouched.
- Merged-away site: the schedule list returns `site_merged: true` when the schedule's site was merged into another site; Settings shows a "Site merged" chip with a hover hint. Display only, no new rule or column; the schedule keeps working until the admin picks the kept site.
