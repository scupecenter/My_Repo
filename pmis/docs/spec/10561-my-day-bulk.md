# C5-14 — Bulk actions from inside the "My Day" page (migration 10561, contract 0.15.10561)

## The allowed set, decided once (rule 3)

Approve and start stay in their full screens — they are NOT actions here, and asking for
them is a 422. What remains, per box:

- **mentions** (unread mentions) and **followed** (followed changes): `mark_read`
  (read = drop from the box) and `snooze` (hide until a date).
- **late** / **due_today** (tasks): `postpone` — the planned date, through the same
  per-item endpoint a single edit uses (`PATCH /tasks/{id}`), with the same per-item
  rules; refusals are counted, nothing is forced.

## What it builds

- `POST /me/day/bulk` (`MyDayBulkRequest`/`MyDayBulkResult`): `{box, action, ids[],
  until?}`. It reuses the notification rows and the inbox visibility rules (own in-app
  rows only; a module/region taken away later hides the row), answers
  `{box, action, requested, applied, skipped}`, and writes ONE audit row per call
  (`my_day_bulk`: action + box + counts + ids). Rows the caller cannot see are skipped
  and counted, never an error and never leaked. Snooze follows the single-item rule
  (a datetime, or a plain date = the start of that day in Tripoli time; future, within
  a year). At most `bulk_max_items` ids per call.
- Settings: `ui.features` section `my_day` gains `bulk_max_items` (default 50, 1–200).
  The migration accepts the section with or without the C5-13 keys, so it merges
  before or after C5-13.
- Web: `MyDayBulkBar` — the checkbox toolbar of the My Day page (M5-7), with the
  preview "will apply to N items" before anything runs and the result
  (applied / skipped) after it. The over-threshold confirmation reuses `useBulkConfirm`.
- Tests: API (`my-day-bulk.test.ts` — 401, approve/start refused, own rows applied and
  foreign ids skipped with one audit row, snooze validation, the settings seed) and web
  (`myDayBulkBar.test.tsx` — preview, mark as read, snooze, postpone offered and
  approve/start absent on the task boxes).

## Stacking

Branches from main. **Merge after M5-7** (the page that mounts the bar). The endpoint,
settings and bar are complete on their own before that. The `my_day` section edits
touch the same lines as C5-13 (seed, validation, InterfaceSettings, UiMyDay, the seed
tests) — rebase on whichever of the two merges first.
