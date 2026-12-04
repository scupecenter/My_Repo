# FR-6: label kinds from entity_kinds catalogue (1980)

Spec note for PR #1852, extracted from the diff against its base branch (`build/fr6-column-locks-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-6: label kinds from entity_kinds catalogue (1980)
- Base branch: `build/fr6-column-locks-reland`
- Size: 6 files changed, 9 insertions(+), 577 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- none

## Files
Code:
- `apps/api/src/app.module.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `db/sql/921_entity_kinds.sql`
- `db/sql/922_record_links.sql`
- `db/sql/923_file_sources.sql`
- `db/sql/924_entity_features.sql`
Tests:
- none
Docs:
- none
