# feat: site cancellation flow - spec + SC-2 derived marker and engineer-list exclusion

Spec note for PR #1628, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: site cancellation flow - spec + SC-2 derived marker and engineer-list exclusion
- Base branch: `main`
- Size: 25 files changed, 169 insertions(+), 22 deletions(-)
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
- en (2): site_cancelled, site_cancelled_title
- ar (2): site_cancelled, site_cancelled_title

## Tests added
- My Work drops the tasks of a cancelled site (${c.locale}, ${c.w}px) (`apps/web/e2e/site-cancelled.spec.ts`)
- site cancelled marker (SC-2) (`apps/web/src/pages/siteCancelledBadge.test.tsx`)
- marks a card whose site is cancelled and stays quiet otherwise (`apps/web/src/pages/siteCancelledBadge.test.tsx`)
- My Work leaves out the tasks of cancelled sites (en) (`apps/web/src/pages/siteCancelledBadge.test.tsx`)
- My Work leaves out the tasks of cancelled sites (ar) (`apps/web/src/pages/siteCancelledBadge.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/kanban/kanban.service.ts`
- `apps/api/src/workflow/my-day.service.ts`
- `apps/api/src/workflow/my-work.service.ts`
- `apps/api/src/workflow/task-view.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/TaskTiming.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.boards.ts`
- `apps/web/src/mocks/handlers.ts`
- `apps/web/src/mocks/sites.ts`
- `apps/web/src/pages/MyWork.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/web/e2e/site-cancelled.spec.ts`
- `apps/web/src/components/components.test.tsx`
- `apps/web/src/components/taskTiming.test.tsx`
- `apps/web/src/pages/siteCancelledBadge.test.tsx`
- `apps/web/src/pages/w8Rollout.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-sc2-site-cancelled.md`
- `docs/customer/site-cancellation.md`
