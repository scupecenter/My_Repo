# feat(entities): one activity feed of history and comments (FR-6 step 2)

Spec note for PR #1504, extracted from the diff against its base branch (`feat/fr6-labels-catalogue`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(entities): one activity feed of history and comments (FR-6 step 2)
- Base branch: `feat/fr6-labels-catalogue`
- Size: 9 files changed, 99 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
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
- merges history and comments into one feed with include=comments, oldest first, and pages it (`apps/api/test/entity-actions.test.ts`)

## Files
Code:
- `apps/api/src/app.module.ts`
- `apps/api/src/relations/entity-actions.service.ts`
- `apps/web/src/api/schema.d.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/entity-actions.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-entity-activity-feed.md`
- `docs/ops/entity-activity-feed.md`
