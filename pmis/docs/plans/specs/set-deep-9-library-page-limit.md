# SET-DEEP-9: the Library page cap in Settings

Settings deep review item 9. Migration 1631 (mirror `db/sql/1246_library_page_limit.sql`), contract 0.15.1631.

## Goal

The Library archive list capped one page at 200 rows in the code (`parseLimit` in the API, shared by every list). The cap becomes an operational limit a
System Admin can see and change in Settings > Security > Limits, with the number the code used before as the default.

## Shape

- One key `library.page_max` in `ops_limits_catalogue()` (group `media`, unit `rows`, default 200, range 10 to 1000), patched in place, anchored on the
  first key of the list, idempotent (the pattern of 0563, 0571 and 0531). The write door stays `admin_set_ops_limits`: System Admin only, a reason, a
  step-up, If-Match, audited `ops_limits_update`. No new table, door, grant or permission.
- The API reads the value through the 30-second ops-limits cache (`limit()` in `src/ops/ops-limits`), so a change applies within 30 seconds and a database
  that cannot be read keeps the last values.
- `parseLimit(raw, max = 200)` takes the cap as an argument; the default argument keeps every other caller on 200 unchanged. Only
  `documents/library.service.ts` passes `limit('library.page_max')`. A page above the cap is refused with 422, path `/limit`, as before.
- Settings page, mocks and EN/AR labels follow the existing limit keys; no new group or unit.

## Out of scope

The page caps of the other lists (they keep the shared cap of 200 in the code). A client-chosen default page size (stays 50).
