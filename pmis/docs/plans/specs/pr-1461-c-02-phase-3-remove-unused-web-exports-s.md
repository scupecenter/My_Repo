# C-02 phase 3: remove unused web exports (scan + tsc + lint)

Spec note for PR #1461, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: C-02 phase 3: remove unused web exports (scan + tsc + lint)
- Base branch: `main`
- Size: 26 files changed, 105 insertions(+), 172 deletions(-)
- Class: Behavior-changing: touches apps/web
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
- `HANDOVER.md`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/library.ts`
- `apps/web/src/api/media.ts`
- `apps/web/src/api/msg.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/scenario.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/siteMaster.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/workflowEditor.ts`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/lib/taskErrors.ts`
- `apps/web/src/mocks/adminData.ts`
- `apps/web/src/mocks/orgData.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/dashboardCharts.tsx`
- `apps/web/src/pages/settings/wf/Conditions.tsx`
- `apps/web/src/pages/settings/wf/model.ts`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-03-c02-web-dead.md`
- `docs/ops/c02-phase3-web-dead.md`
- `docs/plans/2026-12-04-pr-1461-c-02-phase-3-remove-unused-web-exports-s.md`
- `docs/plans/specs/pr-1461-c-02-phase-3-remove-unused-web-exports-s.md`
