# FR-4 step 2b batch 2: pages on the shared state kinds, guard finalized

Spec note for PR #1501, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-4 step 2b batch 2: pages on the shared state kinds, guard finalized
- Base branch: `main`
- Size: 61 files changed, 871 insertions(+), 165 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1382_fr4_state_kind.sql
- Contract (`contracts/openapi.yaml`): changed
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
- FR-4: the kind of a list value (`apps/api/test/fr4-state-kind.test.ts`)
- defaults to neutral, accepts the seven kinds and refuses any other, in the editor and in the database (`apps/api/test/fr4-state-kind.test.ts`)
- backfills the shipped state lists by their codes and leaves the rest neutral (`apps/api/test/fr4-state-kind.test.ts`)
- the register field options carry the kind (`apps/api/test/fr4-state-kind.test.ts`)
- FR-4 StateChip (`apps/web/src/components/StateChip.test.tsx`)
- draws each of the seven kinds with its own tone pair (`apps/web/src/components/StateChip.test.tsx`)
- a value colour wins over the kind tone (`apps/web/src/components/StateChip.test.tsx`)
- the fixed table maps the record states and an unknown code is neutral (`apps/web/src/components/StateChip.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1382_fr4_state_kind/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/registers/list-catalogues.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/CompanyOnboarding.tsx`
- `apps/web/src/components/DelayPeriods.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/ExportDialog.tsx`
- `apps/web/src/components/ExportLog.tsx`
- `apps/web/src/components/GoalsPanel.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterQuickPreview.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteApplicability.tsx`
- `apps/web/src/components/SiteDispatch.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/components/StateChip.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/TaskRow.tsx`
- `apps/web/src/components/TaskTiming.tsx`
- `apps/web/src/components/UserDialogs.tsx`
- `apps/web/src/lib/stateKinds.ts`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Groups.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/StatusUpdates.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/logs/IntegrityRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/SystemLog.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
- `contracts/openapi.yaml`
- `db/sql/1382_fr4_state_kind.sql`
- `tools/check-tone-maps.sh`
Tests:
- `apps/api/test/fr4-state-kind.test.ts`
- `apps/web/src/components/StateChip.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-fr4-convert-components.md`
- `docs/changelog-fragments/2026-12-01-fr4-convert-pages.md`
- `docs/changelog-fragments/2026-12-01-fr4-state-chip.md`
- `docs/changelog-fragments/2026-12-01-fr4-state-kind.md`
