# LH-11 (R3-26, re-land of #961): link guards against self, duplicate and loop links (migration 1673)

Spec note for PR #1769, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-11 (R3-26, re-land of #961): link guards against self, duplicate and loop links (migration 1673)
- Base branch: `feat/fr2-record-links-v2`
- Size: 16 files changed, 461 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1673_link_guards.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- settings.lt_guards
- settings.lt_guards_note
- settings.lt_block_self
- settings.lt_block_dup
- settings.lt_block_loop

## Strings added (key names)
- en (5): lt_guards, lt_block_self, lt_block_dup, lt_block_loop, lt_guards_note
- ar (5): lt_guards, lt_block_self, lt_block_dup, lt_block_loop, lt_guards_note

## Tests added
- link guards (`apps/api/test/link-guards.test.ts`)
- the link type carries the three switches, self and duplicate on, loop off (`apps/api/test/link-guards.test.ts`)
- a switch is saved with a reason, If-Match and an audit row, and a non-boolean is refused (`apps/api/test/link-guards.test.ts`)
- a record cannot link to itself (`apps/api/test/link-guards.test.ts`)
- with the self guard switched off the same save goes through (`apps/api/test/link-guards.test.ts`)
- shows the three link guards in the edit dialog, self and duplicate on and loop off (`apps/web/src/pages/settings/linkTypesSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1673_link_guards/migration.sql`
- `apps/api/src/relations/link-types.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/LinkTypesSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1673_link_guards.sql`
Tests:
- `apps/api/test/link-guards.test.ts`
- `apps/web/src/pages/settings/linkTypesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-link-guards.md`
