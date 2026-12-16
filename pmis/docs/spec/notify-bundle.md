# Spec: fold repeated notices in the bell (GAP2-04, migration 8904, contract 0.15.8904)

Status: built. Owner decision: close the notification gaps in full, with settings.

## What it does
- The bell shows notices of the same kind about the same record (same entity, or the same link when there is no entity) that arrive within a window as one row with a count (×N). The newest notice leads the row.
- Opening a folded row opens the newest notice and, when the setting is on, marks every notice in the row read (the existing read call for each, no new endpoint).
- Nothing is deleted, merged or changed on the server. Every notice stays in the Inbox and keeps its own state. Personal preferences, do not disturb, digest, snooze, escalation and the 10-minute server dedupe are untouched.

## Setting
`ui.features` section `notify_bundle` (Settings > Screens > Interface): `enabled` (default off), `min_count` 2 to 20 (3), `window_hours` 1 to 168 (24), `mark_all_on_open` (true). Server-validated (422 `unknown_key`, `invalid`, `out_of_range` at `/sections/notify_bundle/...`). Migration 8904 patches `ui_features_seed()` and `ui_features_validate()` in place. No table, no grant, no permission key.

## Notes
- The Inbox already groups by record or kind (triage `group`), so the fold is only in the bell.
- Tests: `lib/notifyBundle.test.ts`; the bell regression (`phase4b.test.tsx`) and the i18n suites pass; `apps/api/test/ui-features.test.ts` carries the new seed.
