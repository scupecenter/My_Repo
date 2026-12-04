# Settings SET-PROP-8: the register default sort

Status: built in this PR (contract 0.15.4074, migration 4074, mirror `db/sql/4074_register_default_sort.sql`). Stacked on the page-size PR (SET-DEEP-21, migration 4070), the first half of the same agreed row.

## Requirements
The agreed row SET-PROP-8, "default page size and sort", was half built: the page size is a setting, the sort was fixed in the code (newest first by creation time). Make the sort an admin setting in the same way.

## Decisions
- The setting `registers.default_sort`: `newest` or `oldest`, by creation time. Unset means `newest`, the order the code used before, so nothing changes until an admin saves (off by default, same as the page size).
- Reuse: the `settings` table and the audited definer pattern of migration 4070. No table, no permission key, no role, no grant change.
- Every signed-in user reads it (every register list orders with it); a change needs `admin.settings` edit for all regions, a reason and If-Match; one audit row `register_default_sort_set` with the value before and after.
- The order is applied on the server, where the page cursor lives: the web sends nothing new. Both the page query and the cursor (`(created_at, id)` after or before the last row) follow the setting, so paging stays stable in either direction.

## Built
- Migration 4074: `register_default_sort_json()` (any signed-in user; the sort merged over the default, the ETag version, the last change) and `admin_save_register_default_sort(text, text, integer)` (the door; the value checked in the database, 422 names `/sort`). Owner pmis_definer, PUBLIC revoked, EXECUTE to pmis_definer and pmis_app.
- API (contract tag `settings`): `GET` and `PUT /settings/register-default-sort`, the ETag on both. `RegistersService.listRecords` reads the setting and orders and pages with it.
- Web: the default-sort card at Settings > Registers > Columns beside the page-size card (`RegisterDefaultSortCard.tsx`), English and Arabic; the save invalidates the setting and the record lists so the new order applies at once.
- Mocks mirror the setting (default newest, If-Match, the value check) and the mock records list follows it; the real-API path list has both paths.

## Connections checked
- Only the register records list (`GET /registers/:key/records`) ordered by creation time with a keyset cursor; the history, versions and other lists have their own fixed order and are untouched.
- A change while someone is paging only changes the direction of the next page; the cursor stays valid because it is the same `(created_at, id)` pair.
