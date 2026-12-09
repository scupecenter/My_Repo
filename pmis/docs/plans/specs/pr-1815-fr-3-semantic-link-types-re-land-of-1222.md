# FR-3 semantic link types (re-land of #1222, migration 1676)

Spec note for PR #1815, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-3 semantic link types (re-land of #1222, migration 1676)
- Base branch: `feat/fr2-record-links-v2`
- Size: 18 files changed, 496 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1676_link_types_manual.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /record-links (`apps/api/src/relations/link-types.controller.ts`)
- DELETE /record-links/:id (`apps/api/src/relations/link-types.controller.ts`)

## Contract paths added
- /record-links/{id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- manual record links (migration 1676) (`apps/api/test/record-link-manual.test.ts`)
- seeds the four semantic types (`apps/api/test/record-link-manual.test.ts`)
- adds, shows and removes a relates link between two records; the viewer cannot write (`apps/api/test/record-link-manual.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1676_link_types_manual/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/relations/link-types.controller.ts`
- `apps/api/src/relations/link-types.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RecordLinkChips.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/1676_link_types_manual.sql`
Tests:
- `apps/api/test/record-link-manual.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-link-types-manual.md`
- `docs/reference/relations-map.md`
