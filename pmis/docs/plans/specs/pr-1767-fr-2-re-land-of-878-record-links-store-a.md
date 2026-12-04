# FR-2 (re-land of #878): record links store and link types (migration 1672)

Spec note for PR #1767, extracted from the diff against its base branch (`feat/fr1-entity-kinds`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-2 (re-land of #878): record links store and link types (migration 1672)
- Base branch: `feat/fr1-entity-kinds`
- Size: 36 files changed, 1985 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1672_record_links.sql, 2771_file_limits.sql, 2772_job_hours.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- PUT /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- GET /link-types (`apps/api/src/relations/link-types.controller.ts`)
- GET /record-links (`apps/api/src/relations/link-types.controller.ts`)
- PATCH /settings/link-types/:code (`apps/api/src/relations/link-types.controller.ts`)
- GET /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- PUT /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- POST /settings/schedules/run-now (`apps/api/src/schedules/schedules.controller.ts`)

## Contract paths added
- /link-types
- /settings/link-types/{code}
- /record-links

## Schema models added
- none

## Settings keys referenced
- settings.lt_title
- settings.lt_note
- settings.lt_code
- settings.lt_name
- settings.lt_from
- settings.lt_count
- settings.lt_state
- settings.lt_active
- settings.lt_hidden
- common.edit
- settings.lt_edit
- settings.lt_saved
- settings.lt_name_en
- settings.lt_name_ar
- settings.lt_order

## Strings added (key names)
- en (15): section_registers_link-types, lt_title, lt_note, lt_code, lt_name, lt_from, lt_count, lt_state, lt_active, lt_hidden, lt_edit, lt_saved, lt_name_en, lt_name_ar, lt_order
- ar (15): section_registers_link-types, lt_title, lt_note, lt_code, lt_name, lt_from, lt_count, lt_state, lt_active, lt_hidden, lt_edit, lt_saved, lt_name_en, lt_name_ar, lt_order

## Tests added
- record links (`apps/api/test/record-links.test.ts`)
- lists the seeded link type with its count (`apps/api/test/record-links.test.ts`)
- a rename needs a reason and If-Match, is audited, and an unknown field or type is refused (`apps/api/test/record-links.test.ts`)
- a person without the admin right cannot edit (`apps/api/test/record-links.test.ts`)
- the store holds exactly the declared link fields that carry a record id (no row missing, none extra) (`apps/api/test/record-links.test.ts`)
- the sync follows a change of the field and of the declaration (`apps/api/test/record-links.test.ts`)
- reading the links of a record needs a known kind, a uuid and a record the caller can read (`apps/api/test/record-links.test.ts`)
- Settings, link types (`apps/web/src/pages/settings/linkTypesSettings.test.tsx`)
- lists the link types and renames one with a reason (`apps/web/src/pages/settings/linkTypesSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1672_record_links/migration.sql`
- `apps/api/prisma/migrations/2771_file_limits/migration.sql`
- `apps/api/prisma/migrations/2772_job_hours/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/file-limits/file-limits.controller.ts`
- `apps/api/src/file-limits/file-limits.schema.ts`
- `apps/api/src/file-limits/file-limits.service.ts`
- `apps/api/src/file-limits/file-limits.ts`
- `apps/api/src/relations/link-types.controller.ts`
- `apps/api/src/relations/link-types.service.ts`
- `apps/api/src/schedules/job-hours.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/schedules/schedules.schema.ts`
- `apps/api/src/schedules/schedules.service.ts`
- `apps/web/src/api/linkTypes.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/LinkTypesSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1672_record_links.sql`
- `db/sql/2771_file_limits.sql`
- `db/sql/2772_job_hours.sql`
Tests:
- `apps/api/test/record-links.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/linkTypesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-fr2-record-links.md`
- `docs/changelog-fragments/2026-12-03-fr2-record-links.md`
- `docs/customer/record-links.md`
