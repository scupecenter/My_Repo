# Mirror of migration 1167_level_engine_overview carries the same number (db/sql/1167_level_engine_overview.sql)

Spec note for PR #1870, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Mirror of migration 1167_level_engine_overview carries the same number (db/sql/1167_level_engine_overview.sql)
- Base branch: `main`
- Size: 6 files changed, 54 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- 1167 mirror name (`apps/api/test/mirror-1167-name.test.ts`)
- db/sql/1167_level_engine_overview.sql is byte-identical to the prisma migration (`apps/api/test/mirror-1167-name.test.ts`)
- no leftover mirror file under the old 1166 name (`apps/api/test/mirror-1167-name.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/mirror-1167-name.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-mirror-1167-name.md`
