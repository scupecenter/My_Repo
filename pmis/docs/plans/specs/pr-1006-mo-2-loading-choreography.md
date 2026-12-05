# MO-2: loading choreography

Spec note for PR #1006, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: MO-2: loading choreography
- Base branch: `main`
- Size: 127 files changed, 351 insertions(+), 255 deletions(-)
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
- docs.lib.blank_upload
- marks.save
- common.save
- pm.created
- pm.create_draft
- regcols.show
- regcols.hide
- regcols.show_btn
- regcols.hide_btn
- struct.approve_blocked
- wfe.preview
- studio.columns.checking
- studio.columns.check

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- MO-2 loading skeletons (`apps/web/src/components/motionLoading.test.tsx`)
- MO-2 staggered card reveal (`apps/web/src/components/motionLoading.test.tsx`)
- the register gallery grid staggers its first cards, only for 60 cards or fewer (`apps/web/src/components/motionLoading.test.tsx`)
- the dashboard hub tiles stagger (`apps/web/src/components/motionLoading.test.tsx`)
- the stagger rule is the one existing motion-stagger class, which reduced motion already stills (`apps/web/src/components/motionLoading.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/AcquisitionSiteLocation.tsx`
- `apps/web/src/components/AdminTaskOverride.tsx`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/CompanyOnboarding.tsx`
- `apps/web/src/components/CoordsCheck.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DefaultViewsSection.tsx`
- `apps/web/src/components/DelayPeriods.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/EffectiveAccessCard.tsx`
- `apps/web/src/components/EntityRelated.tsx`
- `apps/web/src/components/ExportDialog.tsx`
- `apps/web/src/components/FollowButton.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/HistoryDialog.tsx`
- `apps/web/src/components/InlinePanel.tsx`
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/components/LegacyConversion.tsx`
- `apps/web/src/components/NavProgress.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/Passkeys.tsx`
- `apps/web/src/components/PmDuePanel.tsx`
- `apps/web/src/components/RecordTemplateBar.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/RoadmapSection.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/SiteAdminEdit.tsx`
- `apps/web/src/components/SiteApplicability.tsx`
- `apps/web/src/components/SiteDismantle.tsx`
- `apps/web/src/components/SiteFields.tsx`
- `apps/web/src/components/SiteIdentity.tsx`
- `apps/web/src/components/SiteLinkedRecords.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/SiteRelationsMap.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/States.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/TemplateUploadDialog.tsx`
- `apps/web/src/components/TwoFactor.tsx`
- `apps/web/src/components/UploadStaging.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/components/logs/ChangeDiff.tsx`
- `apps/web/src/components/logs/IntegrityTooLarge.tsx`
- `apps/web/src/pages/Absence.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/ChangePassword.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/CustomRegistersHub.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/ForgotPassword.tsx`
- and 64 more
Tests:
- `apps/web/src/components/motionLoading.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-loading-choreography.md`
