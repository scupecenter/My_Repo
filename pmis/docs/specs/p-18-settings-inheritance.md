# P-18: settings inheritance system > global > project > user

Status: built in PR #3481 (contract 0.15.9152, migration 9152, mirror `db/sql/9152_settings_inheritance.sql`). The Settings screen for the lists is a separate PR (#3509).

## Requirement
P-18 (unified list): settings lists (admin, user, device, multi-project) and the inheritance chain. Until now the `settings` table is one flat global layer.

## Built
- Table `settings_scoped`: one row per key and scope owner. Scopes: `system` (no owner), `project` (a project code), `user` (a user id), `device` (a device id). The `global` layer stays the `settings` table, so no existing reader or writer changes. RLS on and forced. The API role has no direct right on the table (REVOKE ALL in the migration and in `app_grants.sql`); it goes only through the four doors, which are owned by pmis_definer and each check the admin.settings right inside SQL as well as in the API. Writes by the migration role only.
- `settings_resolve(key, project, user, device)`: the effective value and the scope it won at. Order: user, device, project, global, system. A device override beats the project default but never the user's own choice.
- `settings_scoped_list(scope, project, user, device)`: the rows of one list.
- `admin_save_scoped_setting` and `admin_delete_scoped_setting`: guarded writes (`admin.settings` edit, reason, audit rows `scoped_setting_update` and `scoped_setting_delete`). The global layer is not writable here.
- API: `GET /settings/resolved`, `GET/PUT/DELETE /settings/scoped`.
- Data reset: `settings_scoped` is KEEP (configuration), see `docs/ops/data-reset.md`.

## Not changed
No permission key, role or existing grant. The project layer has no foreign key yet (`projects` is not on main); it binds to `projects.code` once #2488 merges. No existing reader uses the scoped layers yet, so nothing changes for any user until a value is saved.
