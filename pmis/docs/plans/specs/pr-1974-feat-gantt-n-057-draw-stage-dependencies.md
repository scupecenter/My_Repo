# feat(gantt): N-057 draw stage dependencies via Change Control (2740, draft)

Spec note for PR #1974, extracted from the diff against its base branch (`gantt/n057-stage-editing`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(gantt): N-057 draw stage dependencies via Change Control (2740, draft)
- Base branch: `gantt/n057-stage-editing`
- Size: 24 files changed, 876 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021606_gantt_stage_links.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:id/stage-links (`apps/api/src/sites/sites.controller.ts`)
- POST /:id/stage-link-proposals (`apps/api/src/sites/sites.controller.ts`)

## Contract paths added
- /sites/{site_id}/stage-links
- /sites/{site_id}/stage-link-proposals

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (12): link, link_tip, link_start, link_done, link_pick_from, link_pick_to, link_ready, link_pick_row, link_add, link_remove, link_send, link_sent
- ar (12): link, link_tip, link_start, link_done, link_pick_from, link_pick_to, link_ready, link_pick_row, link_add, link_remove, link_send, link_sent

## Tests added
- N-057 (migration 2740): a stage link drawn on the Gantt is a Change Control draft; the link exists only after the final approval, and a removal works the same way (`apps/api/test/register-feeds.test.ts`)
- N-057 (3rd part): link two stages through the change flow; an approved link is listed, and one set the wrong way round is flagged (`apps/web/src/components/SiteGantt.test.tsx`)
- linkModel (N-057, stage links) (`apps/web/src/lib/gantt.test.ts`)
- keeps the links whose two stages are on the chart and flags a later stage dated before the earlier one (`apps/web/src/lib/gantt.test.ts`)
- is empty without links (`apps/web/src/lib/gantt.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021606_gantt_stage_links/migration.sql`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/gantt.ts`
- `apps/web/src/mocks/handlers.qc.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021606_gantt_stage_links.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/register-feeds.test.ts`
- `apps/web/src/components/SiteGantt.test.tsx`
- `apps/web/src/lib/gantt.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-gantt-stage-links.md`
- `docs/reference/relations-map.md`
- `docs/spec/gantt-stage-editing.md`
