# feat(bi): one masking list for the AI context and the BI feed, sensitive fields seeded masked (m208)

Spec note for PR #1803, extracted from the diff against its base branch (`feat/m208-bi-tombstones`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(bi): one masking list for the AI context and the BI feed, sensitive fields seeded masked (m208)
- Base branch: `feat/m208-bi-tombstones`
- Size: 25 files changed, 1112 insertions(+), 47 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1843_masked_fields.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/masked-fields (`apps/api/src/common/masked-fields.controller.ts`)
- PUT /settings/masked-fields (`apps/api/src/common/masked-fields.controller.ts`)

## Contract paths added
- /settings/masked-fields

## Schema models added
- none

## Settings keys referenced
- masking.title
- masking.note
- masking.empty
- masking.field_ph
- masking.note_ph
- masking.remove
- masking.add
- masking.save
- masking.invalid
- ui.guard_settings
- settings.audited
- masking.confirm_set

## Strings added (key names)
- en (14): section_data_masking, title, note, empty, field_ph, note_ph, scope_ai, scope_feed, scope_both, add, remove, save, invalid, confirm_set
- ar (14): section_data_masking, title, note, empty, field_ph, note_ph, scope_ai, scope_feed, scope_both, add, remove, save, invalid, confirm_set

## Tests added
- field masking (migration 1843) (`apps/api/test/bi-field-masking.test.ts`)
- maskRun omits the masked columns and row keys, and leaves a run with none untouched (`apps/api/test/bi-field-masking.test.ts`)
- omits a masked field from the feed rows and columns, never a placeholder (`apps/api/test/bi-field-masking.test.ts`)
- serves every column when nothing is masked (`apps/api/test/bi-field-masking.test.ts`)
- drops a masked metric from the dictionary and keeps the others (`apps/api/test/bi-field-masking.test.ts`)
- omits a masked field at all three OData sites: $metadata, the entity set and $count filters never see it (`apps/api/test/bi-field-masking.test.ts`)
- masked fields (1843) (`apps/api/test/masked-fields.test.ts`)
- seeds six sensitive fields masked for both consumers (`apps/api/test/masked-fields.test.ts`)
- applies a scope to its own consumer and both, saves with one audit row, and drops the whole list (`apps/api/test/masked-fields.test.ts`)
- refuses a stale version, an unchanged list, a missing reason, a bad field or scope, a duplicate pair and more than 200 entries (`apps/api/test/masked-fields.test.ts`)
- refuses a caller who is not a System Admin, for the state and for the write (`apps/api/test/masked-fields.test.ts`)
- Settings, masked fields (`apps/web/src/pages/settings/maskedFields.test.tsx`)
- lists the seeded sensitive fields and saves an added field with a reason (`apps/web/src/pages/settings/maskedFields.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1843_masked_fields/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/bi/bi-feed.service.ts`
- `apps/api/src/bi/bi-odata.service.ts`
- `apps/api/src/common/masked-fields.controller.ts`
- `apps/api/src/common/masked-fields.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/MaskedFields.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1843_masked_fields.sql`
Tests:
- `apps/api/test/bi-feed-audit-token.test.ts`
- `apps/api/test/bi-feed-sync.test.ts`
- `apps/api/test/bi-field-masking.test.ts`
- `apps/api/test/bi-metric-dictionary.test.ts`
- `apps/api/test/bi-odata-service.test.ts`
- `apps/api/test/masked-fields.test.ts`
- `apps/web/src/pages/settings/maskedFields.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-field-masking.md`
- `docs/spec/field-masking.md`
