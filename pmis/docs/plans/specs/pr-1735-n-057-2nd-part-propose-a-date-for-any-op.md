# N-057 (2nd part): propose a date for any open stage from the Gantt + bar-edge resize

Spec note for PR #1735, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-057 (2nd part): propose a date for any open stage from the Gantt + bar-edge resize
- Base branch: `main`
- Size: 26 files changed, 867 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021244_gantt_stage_date_proposal.sql, 839_gantt_date_proposal.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /:id/date-proposals (`apps/api/src/sites/sites.controller.ts`)

## Contract paths added
- /sites/{site_id}/date-proposals

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (23): network_legend, move, move_tip, move_stage, move_date, move_reason, move_send, move_sent, move_drag, resize_stage, resize_prev, move_error, zoom, zoom_fit, zoom_quarter, zoom_month, zoom_week, zoom_day, export, export_tip, bars, bar_days, bar_days_short
- ar (23): network_legend, move, move_tip, move_stage, move_date, move_reason, move_send, move_sent, move_drag, resize_stage, resize_prev, move_error, zoom, zoom_fit, zoom_quarter, zoom_month, zoom_week, zoom_day, export, export_tip, bars, bar_days, bar_days_short

## Tests added
- draws a bar for the duration of a stage, and the viewer can switch the bars off (`apps/web/src/components/SiteGantt.test.tsx`)
- a milestone date is proposed through the change flow, not written (needs a reason) (`apps/web/src/components/SiteGantt.test.tsx`)
- N-057 (2nd part): a plain stage offers the drag, and the bar edges propose the stage and the previous stage (`apps/web/src/components/SiteGantt.test.tsx`)
- buildGantt stage bars (`apps/web/src/lib/gantt.test.ts`)
- measures a stage from the one before it, and leaves the first and an out-of-order one without a bar (`apps/web/src/lib/gantt.test.ts`)
- ganttExport (`apps/web/src/lib/ganttExport.test.ts`)
- fits the card at the fit level and widens the ruler at the others (`apps/web/src/lib/ganttExport.test.ts`)
- draws one picture with the stage name, its dates and the today line (`apps/web/src/lib/ganttExport.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021243_gantt_date_proposal/migration.sql`
- `apps/api/prisma/migrations/202701021244_gantt_stage_date_proposal/migration.sql`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/gantt.ts`
- `apps/web/src/lib/ganttExport.ts`
- `apps/web/src/mocks/handlers.qc.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021244_gantt_stage_date_proposal.sql`
- `db/sql/839_gantt_date_proposal.sql`
Tests:
- `apps/web/src/components/SiteGantt.test.tsx`
- `apps/web/src/lib/gantt.test.ts`
- `apps/web/src/lib/ganttExport.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-gantt-stage-editing.md`
- `docs/customer/README.md`
- `docs/customer/gantt-move-milestone.md`
- `docs/customer/gantt-zoom-export.md`
- `docs/spec/gantt-stage-editing.md`
