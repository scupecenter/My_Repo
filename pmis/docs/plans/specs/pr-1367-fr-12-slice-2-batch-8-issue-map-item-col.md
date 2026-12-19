# FR-12 slice 2 batch 8: issue map, item columns and SLA tasks on the shared table

Spec note for PR #1367, extracted from the diff against its base branch (`feat/fr12-tablekit-7`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 8: issue map, item columns and SLA tasks on the shared table
- Base branch: `feat/fr12-tablekit-7`
- Size: 22 files changed, 311 insertions(+), 95 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1501_status_update_teams_list.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- tstd.empty
- itemcols.code
- itemcols.name
- itemcols.name_ar
- itemcols.name_en
- itemcols.inline_need_name
- itemcols.type
- itemcols.state
- regcols.active
- regcols.inactive
- itemcols.up
- itemcols.move
- itemcols.down
- itemcols.hide
- itemcols.show
- itemcols.empty
- seq.empty
- seq.empty_hint
- links.empty
- links.empty_hint
- links.add
- regstate.empty
- regstate.empty_hint
- rules.versions_empty
- rules.versions_empty_hint
- rules.publish_version

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- the team is the StatusUpdateTeam list (1424, audit B7): a list-added team posts; a deactivated team is refused but stays filterable (`apps/api/test/x-status.test.ts`)
- status updates: the team select reads the Settings list (${locale}) (`apps/web/e2e/status-update-teams.spec.ts`)
- Settings screens on the shared table, batch 8 (`apps/web/src/pages/settings/settingsTable8.test.tsx`)
- lists the issue task map as table rows (`apps/web/src/pages/settings/settingsTable8.test.tsx`)
- lists the SLA tasks as table rows (`apps/web/src/pages/settings/settingsTable8.test.tsx`)
- lists the warehouse item columns as table rows (`apps/web/src/pages/settings/settingsTable8.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1501_status_update_teams_list/migration.sql`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/pages/StatusUpdates.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/1501_status_update_teams_list.sql`
Tests:
- `apps/api/test/x-status.test.ts`
- `apps/web/e2e/status-update-teams.spec.ts`
- `apps/web/src/pages/settings/settingsTable8.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-status-update-teams-list.md`
- `docs/changelog-fragments/2026-12-03-fr12-batch-8.md`
