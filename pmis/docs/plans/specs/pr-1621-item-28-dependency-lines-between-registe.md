# Item 28: dependency lines between register records (Gantt overlay), migration 1528

Spec note for PR #1621, extracted from the diff against its base branch (`item28`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 28: dependency lines between register records (Gantt overlay), migration 1528
- Base branch: `item28`
- Size: 23 files changed, 495 insertions(+), 76 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1528_site_gantt_record_lines.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:id/record-links (`apps/api/src/sites/sites.controller.ts`)

## Contract paths added
- /sites/{site_id}/record-links

## Schema models added
- none

## Settings keys referenced
- ui.sg_record_lines

## Strings added (key names)
- en (4): recs_title, recs_legend, recs_empty, sg_record_lines
- ar (4): recs_title, recs_legend, recs_empty, sg_record_lines

## Tests added
- record links of a site (`apps/api/test/site-record-links.test.ts`)
- lists linked records with their lines; a caller without the register view right sees neither the record nor the line (`apps/api/test/site-record-links.test.ts`)
- SiteGantt record dependency lines (item 28, switch site_gantt.record_lines) (`apps/web/src/components/SiteGantt.test.tsx`)
- is absent by default and, when switched on, draws a line per link: red where the waiting record is dated earlier (`apps/web/src/components/SiteGantt.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1528_site_gantt_record_lines/migration.sql`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/uiSiteGantt.ts`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteRecordLines.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.sites.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/SiteGanttSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1528_site_gantt_record_lines.sql`
Tests:
- `apps/api/test/site-record-links.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/SiteGantt.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-record-dependency-lines.md`
