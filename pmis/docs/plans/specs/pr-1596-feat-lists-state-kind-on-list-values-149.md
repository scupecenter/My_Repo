# feat(lists): state kind on list values (1498)

Spec note for PR #1596, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(lists): state kind on list values (1498)
- Base branch: `main`
- Size: 18 files changed, 340 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1498_list_value_kind.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- lists.kind
- lists.kind_hint
- lists.kind_none

## Strings added (key names)
- en (18): title, note, reason, suggest, no_suggestion, apply, apply_hint, need_reason, applied, open, wait, done, late, lock, quick_edit, kind, kind_none, kind_hint
- ar (18): title, note, reason, suggest, no_suggestion, apply, apply_hint, need_reason, applied, open, wait, done, late, lock, quick_edit, kind, kind_none, kind_hint

## Tests added
- list value state kind (`apps/api/test/list-value-kind.test.ts`)
- the db/sql mirror is byte-identical to the migration (`apps/api/test/list-value-kind.test.ts`)
- the column is nullable and the database check allows exactly the five kinds (`apps/api/test/list-value-kind.test.ts`)
- the API schema accepts the same five kinds, nullable and optional (`apps/api/test/list-value-kind.test.ts`)
- the web helper lists the same five kinds in the same order (`apps/api/test/list-value-kind.test.ts`)
- both services read the column and return it (`apps/api/test/list-value-kind.test.ts`)
- WH-25: a value with a kind and no colour shows as a state chip; an admin colour wins; colours off stays plain (`apps/web/src/components/FieldValue.test.tsx`)
- isStateList (`apps/web/src/components/StateKindPanel.test.tsx`)
- matches status lists only (`apps/web/src/components/StateKindPanel.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1498_list_value_kind/migration.sql`
- `apps/api/src/registers/list-catalogues.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FieldValue.tsx`
- `apps/web/src/components/StateKindPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/stateKind.ts`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/pages/settings/Lists.tsx`
- `contracts/openapi.yaml`
- `db/sql/1498_list_value_kind.sql`
Tests:
- `apps/api/test/list-value-kind.test.ts`
- `apps/web/src/components/FieldValue.test.tsx`
- `apps/web/src/components/StateKindPanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-state-kind.md`
- `docs/spec/state-chip-coverage.md`
