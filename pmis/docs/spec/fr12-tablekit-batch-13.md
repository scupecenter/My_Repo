# FR-12 slice 2 batch 13: outbound log, document library and dashboard thresholds on the shared table

Converts three Settings screens to the shared table kit. Presentation only: no new endpoints, permissions or data; the same dialogs and mutations run from the same buttons. No kit change in this batch.

- Settings > Alerts > Outbound delivery log (`outbound-log` testid kept, rows keyed by id).
- Settings > Documents > Types (document library admin: `lib-table`, `lib-row-<code>` with `data-active`, all `lib-version-`/`lib-draft-`/`lib-review-`/`lib-edit-`/`lib-publish-`/`lib-versions-` testids kept, screen filters untouched).
- Settings > Screens > Dashboard (KPI threshold inputs `dsettings-green-`/`dsettings-amber-` kept; green/amber are action columns so the drafts are never searched or exported; `dsettings-kpi-<code>` row testids kept).
- Rollout: pure front end; ships with the stack. New per-screen layout pref keys; nothing migrates.
- Remaining: raw `<table>` screens after this batch: 59 files, 54 in scope. Batches continue stacked on this branch.
- Tests: settingsTable13 (3 tests) plus the touched suites (documents, library, dashboardScorecard, dashboardApprovals, dashboardPins, dashboardPsTable, outboundSettings) green locally; CI gates tsc and the API DB tests.
