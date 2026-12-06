# LH-15 (R3-30, re-land of #984 + #994): linked / not linked operator in the filter, and the Linked records filter on lists

Spec note for PR #1771, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-15 (R3-30, re-land of #984 + #994): linked / not linked operator in the filter, and the Linked records filter on lists
- Base branch: `feat/fr2-record-links-v2`
- Size: 13 files changed, 94 insertions(+), 12 deletions(-)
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
- en (2): linked, not_linked
- ar (2): linked, not_linked

## Tests added
- linked filter operator (`apps/api/test/linked-filter.test.ts`)
- offers exactly linked and not_linked on a link field (`apps/api/test/linked-filter.test.ts`)
- compiles linked to an EXISTS over the link store and not_linked to NOT EXISTS, with no bound value (`apps/api/test/linked-filter.test.ts`)
- combines with other conditions in the same tree (`apps/api/test/linked-filter.test.ts`)
- refuses the operators of other field types on a link field, and linked on a text field (`apps/api/test/linked-filter.test.ts`)
- limits a list of one kind of record to the links of that kind (LH-15 follow-up: sites, tasks, documents) (`apps/api/test/linked-filter.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/views/filter-compiler.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FilterBuilder.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/linked-filter.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-linked-filter-lists.md`
- `docs/changelog-fragments/2026-12-02-linked-filter.md`
- `docs/customer/record-links.md`
