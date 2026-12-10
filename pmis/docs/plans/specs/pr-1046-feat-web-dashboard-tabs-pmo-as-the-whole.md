# feat(web): dashboard tabs, PMO as the whole with CW and TE as parts

Spec note for PR #1046, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dashboard tabs, PMO as the whole with CW and TE as parts
- Base branch: `main`
- Size: 10 files changed, 217 insertions(+), 29 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (9): pmo_sub, cw_sub, te_sub, parts_of, cw_full, te_full, back_whole, sites, breadcrumb
- ar (9): pmo_sub, cw_sub, te_sub, parts_of, cw_full, te_full, back_whole, sites, breadcrumb

## Tests added
- DashTabStrip (`apps/web/src/pages/dashboardTabStrip.test.tsx`)
- shows PMO as the whole, the parts under it, and a way back from a part (`apps/web/src/pages/dashboardTabStrip.test.tsx`)
- without PMO there is no parent link and no connector (`apps/web/src/pages/dashboardTabStrip.test.tsx`)
- on PMO there is no breadcrumb (`apps/web/src/pages/dashboardTabStrip.test.tsx`)
- DashTabStrip counts (`apps/web/src/pages/dashboardTabStrip.test.tsx`)
- shows a count only for a scope that has one (`apps/web/src/pages/dashboardTabStrip.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardTabStrip.tsx`
- `apps/web/src/styles/index.css`
Tests:
- `apps/web/src/pages/dashboardTabStrip.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-tabs-parts.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-tabs-parts.md`
