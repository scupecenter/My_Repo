# Announcement targets: checked when written, counted as uses (links and relations gap 23)

Migration 4280, contract 0.15.4280. No table, no column, no new right.

## What it is
An announcement is aimed at users, groups, roles and departments. The four kinds share one column, `announcement_targets.target_id`, so the table cannot carry a foreign key. Two things were missing:
1. Nothing checked that a target exists when the announcement was sent.
2. `role_in_use()` did not count a role that an announcement was aimed at.

## What changed
- `ann_send()` refuses an id that is no user, group, role or department. The API answers 422 `validation_failed` with `errors[].code = unknown_target` at `/audience`. Nothing is stored. Rows already stored are not touched. An inactive group, role or department is still accepted as before (an inactive group reaches nobody, as before).
- `role_in_use()` counts `announcement_targets` of kind `role`. It guards the SQL delete door of a role (`roles_guard`). No route deletes a role, so the visible effect is on that door only.
- `Role`, `Group` and `Department` carry `announcement_count` (announcements aimed at them). The role, group and department screens show "Announcements: n" when it is above zero.

## What did not change
- Who receives an announcement. Same recipient rule.
- Role deactivation. The API still refuses it only while an assignment has not ended; an announcement alone does not block it.
- Group and department delete: no route exists.

## Settings
None. This is a validity check and a count, with no rule to switch.

## Inventory (apply / skip)
| Part | Decision |
|---|---|
| Check the target on send | applied |
| role_in_use counts announcements | applied |
| Used-by count on role, group, department screens | applied |
| Foreign key on target_id | skipped: four kinds share one column |
| Block deactivation by announcements | skipped: would freeze a role forever after one announcement |
| Health check over rows already stored | belongs to the settings-reference health check (gap 8, Registers) |

## Tests
API: unknown id for each kind answers 422 `unknown_target` and stores nothing; `role_in_use` turns true after an announcement; `announcement_count` on role, group and department. Web: the count shows above zero and is hidden at zero (roles, departments).
