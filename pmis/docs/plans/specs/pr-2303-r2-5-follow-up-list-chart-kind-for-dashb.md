# R2-5 follow-up: list chart kind for dashboard widgets (4833)

Spec note for PR #2303, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R2-5 follow-up: list chart kind for dashboard widgets (4833)
- Base branch: `main`
- Migration: 4927_widget_list_kind 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/dashboard/custom-widgets.schema.ts`
- `apps/api/src/dashboard/custom-widgets.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/dashboardCustomWidget.tsx`
- `apps/web/src/pages/dashboardCustomWidgets.test.tsx`
- `apps/web/src/pages/settings/CustomWidgets.tsx`
## Tests
- `apps/web/src/pages/dashboardCustomWidgets.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-widget-list-kind.md`
