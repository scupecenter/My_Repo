# L-A2: entity links, show all related records

Spec note for PR #1219, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A2: entity links, show all related records
- Base branch: `main`
- Size: 17 files changed (prepared on main 0b9d15be653d in wave11 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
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
- en (4): show_all, warehouse_movement, meeting, site
- ar (4): show_all, warehouse_movement, meeting, site

## Tests added
- entity related: one group in full (L-A2) (`apps/api/test/entity-related-rules.test.ts`)
- lists up to the given cap instead of the first MAX_ITEMS (`apps/api/test/entity-related-rules.test.ts`)
- entity related: kinds (L-A2) (`apps/api/test/entity-related-rules.test.ts`)
- meeting is a kind of its own (`apps/api/test/entity-related-rules.test.ts`)
- EntityRelated show all (L-A2) (`apps/web/src/components/EntityRelated.test.tsx`)
- shows a Show all button only on a group with more rows than listed (`apps/web/src/components/EntityRelated.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/relations/entity-related.controller.ts`
- `apps/api/src/relations/entity-related.rules.ts`
- `apps/api/src/relations/entity-related.service.ts`
- `apps/web/src/api/entityRelated.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/EntityRelated.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/entity-related-rules.test.ts`
- `apps/web/src/components/EntityRelated.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-entity-links-show-all.md`
- `docs/ops/entity-links-show-all.md`
