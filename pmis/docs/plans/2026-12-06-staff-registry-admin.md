# GAP2-16: staff registry admin, list, add, edit, deactivate, bulk, import (2026-12-06)

## Gap
The contract names GET and POST /staff-registry (list, create), but the API only had the card, the visibility settings and the row edit, and the web had only the hover card and the visibility page. An administrator could not see the registry as a whole, search it, add a person or edit a row without SQL.

## Design
- Migration 9102: `people_staff_list` (search by ID, names, email or phone; team, region, status filters; paged) and `people_create_staff` (the same field checks as `people_save_staff`, duplicates 409, reason, step-up, audit row `staff_registry.created`). No table change. Both check the existing `people_staff_can_admin()` inside. No permission key, grant or RLS change.
- API: `GET /staff-registry` and `POST /staff-registry` on the existing controller, declared before `:employee_id`.
- Web: new tab Staff registry under People admin (`/admin/staff-registry`): search, filters, paged table, add and edit dialogs with reason. Edit uses the existing PATCH door.

- Migration 9103: `people_set_staff_status` (deactivate/reactivate, If-Match, reason, step-up, audit; refuses last admin, self and break-glass) and `people_import_staff` (TPL-STAFF preview diff, apply valid rows only, batch audit). Deactivation disables the linked account through `idm_set_user_status` and revokes its sessions in the same transaction; reactivation is registry-only. Bulk deactivation reuses the single door per row with savepoints (done/skipped/failed). Template download issues TPL-STAFF v1 (hidden `_tpl`, locked headers, drop-downs, instructions); a bad `_tpl`/version is rejected and logged. No table, permission key, grant or RLS change.
- Web: row selection + bulk deactivate, per-row deactivate/reactivate, import dialog (template download, preview, apply), EN/AR.

## Tests
- `pages/staffRegistry.test.tsx`: list and search, add, edit, deactivate/reactivate, bulk, import preview/apply. i18n guards pass.
- `apps/api/test/staff-registry.test.ts`: status doors, linked-account cascade, bulk, TPL-STAFF preview/apply/rejection, template download.
- `tests/db-security/cases/E8_staff_registry_api.sql`: SR-14 door shape updated; SR-15..SR-18 non-admin/no-step-up refusals.

## Data reset
No new table.
