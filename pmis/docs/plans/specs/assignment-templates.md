# Assignment templates (N-046, part 2)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Status (checked against main 2026-12-04): built, code found: `apps/web/src/pages/assignTemplates.test.tsx`, `AssignTemplates`.

Reuses saved views (screen_key `assignment-templates`, `filters` = the bundle) instead of a new table: no migration, no contract change, no new API. Component `AssignTemplates` inside AssignDialog (Tip and aria-label on the delete icon, EN/AR `assignTpl.*`). Dates are relative (`valid_days`). Own templates only; sharing would reuse the saved-view audience later. Test: `pages/assignTemplates.test.tsx`.

## Done (verified 2026-12-09)

- Reuses saved views (screen_key assignment-templates), no migration: web components/AssignTemplates.tsx
- AssignTemplates inside AssignDialog, Tip and aria-label on delete, EN/AR: web components/AssignDialog.tsx
- Relative dates (valid_days); own templates only: AssignTemplates.tsx
- Test pages/assignTemplates.test.tsx: file exists
