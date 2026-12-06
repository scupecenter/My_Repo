# Settings SET-DEEP-21: the register page size

Status: built in this PR (contract 0.15.4070, migration 2784, mirror `db/sql/2784_register_page_size.sql`).

## Requirements
Every register record list fetched 100 rows a page, fixed in the code. Make the page size an admin setting.
Source: Settings review, row SET-DEEP-21.

## Decisions
- The setting `registers.page_size`: a whole number 10 to 500. The default 100 is the size the code used before, so nothing
  changes until an admin saves (keeps the former behaviour).
- Reuse: the `settings` table and the audited definer pattern of migration 2772 (`jobs.hours`). No table, no permission key,
  no role.
- Every signed-in user reads it (every register list pages with it); a change needs `admin.settings` edit for all regions, a
  reason and If-Match; one audit row `register_page_size_update` with the value before and after.

## Built
- Migration 2784: `register_page_size_json()` (any signed-in user; the size merged over the default, the ETag version, the last
  change) and `admin_save_register_page_size(integer, text, integer)` (the door; bounds checked in the database, 422 names
  `/page_size`). Owner pmis_definer, PUBLIC revoked, EXECUTE to pmis_definer and pmis_app.
- API (contract tag `settings`): `GET` and `PUT /settings/register-page-size`, the ETag on both.
- Web: the page-size card at Settings > Registers > Columns above the tabs (`RegisterPageSizeCard.tsx`), English and Arabic;
  the save invalidates the setting and the three lists, so the new size applies at once.
- The three register-row fetches page with the setting (`api/registerPageSize.ts`, `useRegisterPageSize`):
  `useRegisterRecords` (the paged record lists), `useHandoverOpenCounts` (the quality count), `usePendingSiteChanges`
  (the Change Control drafts of a site). Until the setting loads they use 100, as before.
- Mocks mirror the setting (default 100, If-Match, the bounds) plus the real-API path list.

## Connections checked
- The three fetches are the only register-row list reads with a fixed `limit: 100`; the single-record and catalogue reads are
  untouched.
- The audit log reader rules are unchanged: the door writes an ordinary `setting` audit row.
