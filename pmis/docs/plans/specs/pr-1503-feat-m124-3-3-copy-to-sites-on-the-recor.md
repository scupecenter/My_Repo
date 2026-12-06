# feat(m124) 3/3: Copy to sites on the record drawer and row menu (web)

Spec note for PR #1503, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(m124) 3/3: Copy to sites on the record drawer and row menu (web)
- Base branch: `main`
- Size: 31 files changed, 1279 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1415_registers_copy_cap.sql, 1416_registers_copy_mark.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /:key/records/:id/copy-to-sites (`apps/api/src/registers/registers.controller.ts`)
- GET /registers/copy (`apps/api/src/settings/registers-copy-settings.controller.ts`)
- PUT /registers/copy (`apps/api/src/settings/registers-copy-settings.controller.ts`)

## Contract paths added
- /settings/registers/copy
- /registers/{register_key}/records/{record_id}/copy-to-sites

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (21): copy_sites, copy_sites_hint, title, hint, sites, count, fields, fields_hint, reason_label, submit, done, copied, skipped, warning, same_site, not_found, action_forbidden, not_eligible_holder, register_locked, duplicate, validation_failed
- ar (21): copy_sites, copy_sites_hint, title, hint, sites, count, fields, fields_hint, reason_label, submit, done, copied, skipped, warning, same_site, not_found, action_forbidden, not_eligible_holder, register_locked, duplicate, validation_failed

## Tests added
- copy a record to other sites (`apps/api/test/registers-copy-to-sites.test.ts`)
- copies to two sites and skips the site the caller has no right on; the copies start in entry with copied_from; the source is unchanged (`apps/api/test/registers-copy-to-sites.test.ts`)
- keeps the duplicate-number warning when the caller lists the number field, and is idempotent per request id (`apps/api/test/registers-copy-to-sites.test.ts`)
- refuses a request over the Settings limit, the same site, an unknown field and a register without sites; a locked column skips the target (`apps/api/test/registers-copy-to-sites.test.ts`)
- Settings, Registers: the Copy to sites limit registers.copy_max_sites (`apps/api/test/settings-screens-api.test.ts`)
- every signed-in user reads it (default 25, range 1 to 100); a plain user and a one-region delegate cannot change it (`apps/api/test/settings-screens-api.test.ts`)
- validates the value, reason and If-Match; a change is audited with before and after; the same value again is 409 (`apps/api/test/settings-screens-api.test.ts`)
- CopyToSitesDialog (`apps/web/src/components/CopyToSitesDialog.test.tsx`)
- lists only copyable fields, starts the duplicate-warned number unticked, and needs sites and a reason (`apps/web/src/components/CopyToSitesDialog.test.tsx`)
- blocks a request over the Settings limit (`apps/web/src/components/CopyToSitesDialog.test.tsx`)
- sends no field list while the default is untouched, and the narrowed list once changed (`apps/web/src/components/CopyToSitesDialog.test.tsx`)
- shows the copied sites with a link and the skipped sites with the reason (`apps/web/src/components/CopyToSitesDialog.test.tsx`)
- has the same EN and AR keys for the dialog and the two menu labels (`apps/web/src/components/CopyToSitesDialog.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1415_registers_copy_cap/migration.sql`
- `apps/api/prisma/migrations/1416_registers_copy_mark/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/registers-copy-settings.controller.ts`
- `apps/api/src/settings/registers-copy-settings.service.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CopyToSitesDialog.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RowActions.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/registerDuplicate.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/1415_registers_copy_cap.sql`
- `db/sql/1416_registers_copy_mark.sql`
Tests:
- `apps/api/test/registers-copy-to-sites.test.ts`
- `apps/api/test/settings-screens-api.test.ts`
- `apps/web/src/components/CopyToSitesDialog.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-copy-record-to-sites-api.md`
- `docs/changelog-fragments/2026-12-01-copy-record-to-sites-limit.md`
- `docs/changelog-fragments/2026-12-01-copy-record-to-sites-ui.md`
- `docs/reference/relations-map.md`
