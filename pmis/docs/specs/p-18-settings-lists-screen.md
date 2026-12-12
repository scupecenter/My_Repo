# P-18: Settings lists screen

Status: built in this PR (web only; no migration, no contract change). Stacked on PR #3481 (settings inheritance, contract 0.15.9152).

## Requirement
P-18 (unified list): settings lists (admin, user, device, multi-project) and the inheritance system > global > project > user. #3481 carries the table, the resolver, the four list reads and the guarded save and delete. This PR adds the screen.

## Built
- Settings > Data > "Settings lists" (`data/scoped`, System Admin only, `ScopedSettings.tsx`, `api/scopedSettings.ts`).
- One tab per list: system, global, project, user, device. Project, user and device ask for their owner first (project code, user id UUID, device id).
- System, project, user and device lists: add, edit and delete one value. The value is JSON. Every save and delete asks for a reason (min 3 characters) and writes the audit row the API already writes (`scoped_setting_update`, `scoped_setting_delete`).
- The global list is read only: global values stay owned by their own screens.
- English and Arabic strings, "where used" text, MSW mock handlers (`/settings/scoped`, `/settings/resolved`), real-API route list and the sign-in route catalogue.

## Effective tab (follow-up)
- A sixth tab, "Effective" (`scoped-tab-effective`): type a key, optionally a project code and a device id, and see the value it resolves to for the signed-in admin and the layer it comes from (user, device, project, global or system). It reads `GET /settings/resolved` (`admin.settings` view, so system admin only like the rest of the screen); the user is always the caller and project and device are the typed values. Read only, no API, SQL or contract change. "No layer holds this key" shows when the route answers 404.

## Effective column (follow-up)
- Every row of the five lists has a column "Effective for you (layer)": the layer the key resolves from for the signed-in admin (with the project or device of the list when the tab is a project or device list), and the winning value when another layer wins. One read per list: new `GET /settings/resolved-many` (`getResolvedSettings`, contract 0.15.9156, `admin.settings` view, up to 200 keys, same resolver as `GET /settings/resolved`; a key no layer holds is `found` false). Read only, no migration, no grant, no permission key. The user list is another person's list, so the column still shows what the signed-in admin sees.

## Not changed
No new table, role, permission key or grant. Nothing changes for any user until an admin saves a scoped value, and no existing reader uses the scoped layers yet.
