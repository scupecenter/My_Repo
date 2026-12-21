# Assignment templates (N-046, part 2)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Reuses saved views (screen_key `assignment-templates`, `filters` = the bundle) instead of a new table: no migration, no contract change, no new API. Component `AssignTemplates` inside AssignDialog (Tip and aria-label on the delete icon, EN/AR `assignTpl.*`). Dates are relative (`valid_days`). Own templates only; sharing would reuse the saved-view audience later. Test: `pages/assignTemplates.test.tsx`.
