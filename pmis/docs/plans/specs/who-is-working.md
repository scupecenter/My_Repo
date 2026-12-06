# Who is working (PRES)

## Covered
- New read "who is working on this record": lists who is currently editing a record of any register, with the record itself, start time, and an "away" badge when the editor is idle. Only records the reader may already open are shown; the reader never sees themselves.
- `ui.features` section `presence` (two keys: registers, record; both on by default) driving a card in Settings > Screens (batch 3) and avatars in batch 2.
- Batch 2: beside each register's title, avatars of the colleagues currently editing a record of that register; hover shows a card with the record, start time, and "away" badge; clicking opens that record. The in-record "editing now" banner adds an "away" badge for the idle editor.
- Advisory only: no locking and no permission change; builds on the existing "editing now" heartbeat (migration 0345).
Status (checked against main 2026-12-04): appears built, 3 of 4 identifiers and paths it names exist in the code.

Advisory only: nothing is locked, hidden or widened. No grant, role, permission, visibility or audit change. A reader sees only the display names of people on records the reader could already open.

## Excluded
- No locking or permission changes; no deployment.

## Connections checked
- Settings persistence via `ui.features`; i18n EN/AR; the existing editing-heartbeat migration (0345); permissions filter the listing to records the caller may open.

## Docs
- Changelog fragments `2026-12-01-who-is-working-b1.md`, `b2.md`, `b3.md`; customer doc `docs/customer/who-is-working.md`; plans `docs/plans/2026-12-01-who-is-working-b1.md`, `b2.md`, `b3.md`.

## Registers adjusted
- None. New read + presence settings only.

## Rollout
- New migration (4835) with its db/sql mirror, additive only. Presence keys default on; the feature is advisory and can be switched per screen in Settings > Screens > Interface. Not run locally; CI is the first run.
