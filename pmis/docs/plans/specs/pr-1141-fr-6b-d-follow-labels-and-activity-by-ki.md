# FR-6b..d: follow, labels and activity by kind and id

Spec note for PR #1141, extracted from the diff against its base branch (`feat/fr6-entity-comments`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-6b..d: follow, labels and activity by kind and id
- Base branch: `feat/fr6-entity-comments`
- Size: 15 files changed, 552 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- PUT /entities/:kind/:id/follow (`apps/api/src/relations/entity-actions.controller.ts`)
- DELETE /entities/:kind/:id/follow (`apps/api/src/relations/entity-actions.controller.ts`)
- GET /entities/:kind/:id/labels (`apps/api/src/relations/entity-actions.controller.ts`)
- GET /entities/:kind/:id/activity (`apps/api/src/relations/entity-actions.controller.ts`)

## Contract paths added
- /entities/{kind}/{id}/follow
- /entities/{kind}/{id}/labels
- /entities/{kind}/{id}/activity

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- follow, labels and activity by kind (`apps/api/test/entity-actions.test.ts`)
- follows and stops following a site, and the switch in Settings hides the follow (`apps/api/test/entity-actions.test.ts`)
- reads labels of a record, refuses a kind without the feature and a bad id (`apps/api/test/entity-actions.test.ts`)
- gives the same activity as the task history, and a stranger gets 404 on both (`apps/api/test/entity-actions.test.ts`)
- entity follow, labels and activity (`apps/web/src/pages/settings/entityActions.test.tsx`)
- reads labels and activity of a kind that has them and fails for a kind that has none (`apps/web/src/pages/settings/entityActions.test.tsx`)
- follows and stops following (`apps/web/src/pages/settings/entityActions.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/relations/entity-actions.controller.ts`
- `apps/api/src/relations/entity-actions.service.ts`
- `apps/web/src/api/entityFeatures.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/entity-actions.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/entityActions.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1141.md`
- `docs/reference/relations-map.md`
