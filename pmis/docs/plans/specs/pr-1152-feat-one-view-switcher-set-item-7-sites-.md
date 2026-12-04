# feat: one view switcher set (item 7): Sites gallery/chart/pivot, Daily Plan board/calendar, Approvals calendar, movements calendar/timeline

Spec note for PR #1152, extracted from the diff against its base branch (`feat/phone-cards-pages`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: one view switcher set (item 7): Sites gallery/chart/pivot, Daily Plan board/calendar, Approvals calendar, movements calendar/timeline
- Base branch: `feat/phone-cards-pages`
- Size: 27 files changed, 569 insertions(+), 36 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0996_card_mode_defaults.sql, 996_card_mode_defaults.sql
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
- en (21): grant, grant_title, grant_note, granted, grant_unresolved, board_hint, calendar_hint, by, measure, rows, cols, total, other, empty, axis_region, axis_status, axis_scenario, axis_milestone, gallery_hint, chart_hint, pivot_hint
- ar (21): grant, grant_title, grant_note, granted, grant_unresolved, board_hint, calendar_hint, by, measure, rows, cols, total, other, empty, axis_region, axis_status, axis_scenario, axis_milestone, gallery_hint, chart_hint, pivot_hint

## Tests added
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- Item 7: the shared dated views and the Site list gallery, chart and pivot (`apps/web/src/components/viewSwitcher.test.tsx`)
- the calendar draws the dated rows and the timeline one line per row (`apps/web/src/components/viewSwitcher.test.tsx`)
- the Site chart counts sites per status and the pivot totals them (`apps/web/src/components/viewSwitcher.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0996_card_mode_defaults/migration.sql`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/DailyPlanBoard.tsx`
- `apps/web/src/components/DatedViews.tsx`
- `apps/web/src/components/SitesInsights.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
- `db/sql/0996_card_mode_defaults.sql`
- `db/sql/996_card_mode_defaults.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/components/viewSwitcher.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-03-pr-1152.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
