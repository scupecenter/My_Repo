# feat(bi): bi_dataset_changed event kind on the existing outbound engine (m208 h)

Spec note for PR #1792, extracted from the diff against its base branch (`feat/m208-bi-daily-budget`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(bi): bi_dataset_changed event kind on the existing outbound engine (m208 h)
- Base branch: `feat/m208-bi-daily-budget`
- Size: 12 files changed, 166 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1841_bi_dataset_changed_event.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): event_bi_dataset_changed
- ar (1): event_bi_dataset_changed

## Tests added
- bi_dataset_changed outbound event kind (`apps/api/test/bi-dataset-changed.test.ts`)
- is one of the outbound event kinds, matching migration 1841 (`apps/api/test/bi-dataset-changed.test.ts`)
- passes the destination schema like any other kind (`apps/api/test/bi-dataset-changed.test.ts`)
- still refuses an unknown kind (`apps/api/test/bi-dataset-changed.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1841_bi_dataset_changed_event/migration.sql`
- `apps/api/src/integrations/outbound.schema.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `contracts/openapi.yaml`
- `db/sql/1841_bi_dataset_changed_event.sql`
Tests:
- `apps/api/test/bi-dataset-changed.test.ts`
- `apps/web/src/pages/settings/outboundSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-dataset-changed-event.md`
- `docs/spec/bi-feed.md`
