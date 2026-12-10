# Labels read their kinds from the catalogue (FR-6 step 1)

Spec note for PR #1481, extracted from the diff against its base branch (`feat/fr6-entity-follows-labels-activity`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Labels read their kinds from the catalogue (FR-6 step 1)
- Base branch: `feat/fr6-entity-follows-labels-activity`
- Size: 10 files changed, 226 insertions(+), 107 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1682_label_kinds_from_catalogue.sql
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
- labels follow the catalogue of kinds (migration 1980) (`apps/api/test/labels.test.ts`)
- a kind that gets a labels row in entity_features gets labels with no code change; hiding the row stops new labels but not reading (`apps/api/test/labels.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/1682_label_kinds_from_catalogue/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/labels/labels.service.ts`
- `apps/web/src/api/schema.d.ts`
- `contracts/openapi.yaml`
- `db/sql/1682_label_kinds_from_catalogue.sql`
Tests:
- `apps/api/test/labels.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-labels-catalogue.md`
- `docs/ops/entity-labels-catalogue.md`
