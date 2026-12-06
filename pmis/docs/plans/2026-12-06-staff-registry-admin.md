# GAP2-16: staff registry admin, list, add and edit (2026-12-06)

## Gap
The contract names GET and POST /staff-registry (list, create), but the API only had the card, the visibility settings and the row edit, and the web had only the hover card and the visibility page. An administrator could not see the registry as a whole, search it, add a person or edit a row without SQL.

## Design
- Migration 9102: `people_staff_list` (search by ID, names, email or phone; team, region, status filters; paged) and `people_create_staff` (the same field checks as `people_save_staff`, duplicates 409, reason, step-up, audit row `staff_registry.created`). No table change. Both check the existing `people_staff_can_admin()` inside. No permission key, grant or RLS change.
- API: `GET /staff-registry` and `POST /staff-registry` on the existing controller, declared before `:employee_id`.
- Web: new tab Staff registry under People admin (`/admin/staff-registry`): search, filters, paged table, add and edit dialogs with reason. Edit uses the existing PATCH door.

## Tests
- `pages/staffRegistry.test.tsx`: list and search, add, edit. i18n guards pass.

## Data reset
No new table.
