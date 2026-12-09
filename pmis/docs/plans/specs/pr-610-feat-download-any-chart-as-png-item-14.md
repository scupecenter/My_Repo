# feat: download any chart as PNG (item 14)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Spec note for PR #610, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: download any chart as PNG (item 14)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/components/chartPng.test.tsx`
- `apps/web/src/lib/chartPng.ts`
- `apps/web/src/lib/uiExtras.ts`
## Tests
- `apps/web/e2e/chart-png.spec.ts`
- `apps/web/src/components/chartPng.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-chart-png.md`
- `docs/customer/display-extras.md`

## Done (verified 2026-12-09)

#610 merged; EChart.tsx, lib/chartPng.ts, chartPng.test.tsx, e2e chart-png.spec.ts, docs/customer/display-extras.md on main
