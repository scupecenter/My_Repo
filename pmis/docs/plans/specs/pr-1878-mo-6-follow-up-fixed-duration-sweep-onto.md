# MO-6 follow-up: fixed-duration sweep onto the motion role tokens

Spec note for PR #1878, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: MO-6 follow-up: fixed-duration sweep onto the motion role tokens
- Base branch: `main`
- Size: 69 files changed, 513 insertions(+), 107 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 990_motion_levels.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- studio.add_new
- studio.columns.row_actions

## Strings added (key names)
- en (12): settings_mode, motion_level, motion_speed, depth, off, reduced, standard, expressive, fast, normal, flat, raised
- ar (12): settings_mode, motion_level, motion_speed, depth, off, reduced, standard, expressive, fast, normal, flat, raised

## Tests added
- motion_level, motion_speed and depth: in the options, standard by default, chosen personally, validated (`apps/api/test/ui-identity.test.ts`)
- MO-6: level, speed and depth paint attributes; off also turns the motion kill-switch on; standard removes them (`apps/web/src/lib/appearance.test.ts`)
- MO-6: no fixed-duration motion outside the role tokens (`apps/web/src/lib/motionTokensCoverage.test.ts`)
- styles use the motion tokens or a listed exception (`apps/web/src/lib/motionTokensCoverage.test.ts`)
- tsx inline styles use the motion tokens (`apps/web/src/lib/motionTokensCoverage.test.ts`)
- Tailwind utilities run on the tokens and no class sets a fixed duration (`apps/web/src/lib/motionTokensCoverage.test.ts`)
- MO-1 motion roles (`apps/web/src/styles/motionRoles.test.ts`)
- defines the three role durations, scaled by one speed variable (`apps/web/src/styles/motionRoles.test.ts`)
- keeps the old tokens as aliases and the single reduced-motion rule (`apps/web/src/styles/motionRoles.test.ts`)
- has an enter and an exit for dialog and popover, and logical offsets for the toast (`apps/web/src/styles/motionRoles.test.ts`)
- MO-3: the drawer slides from the end edge with a logical sign, in and out (`apps/web/src/styles/motionRoles.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0990_motion_levels/migration.sql`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AnnouncementPopup.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/DrawerFrame.tsx`
- `apps/web/src/components/EnrolCodeDialog.tsx`
- `apps/web/src/components/ExportDialog.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/MediaViewer.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/Pipeline.tsx`
- `apps/web/src/components/QuickTour.tsx`
- `apps/web/src/components/RegisterQuickPreview.tsx`
- `apps/web/src/components/ResetResultDialog.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/ShortcutsHelp.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/SiteQr.tsx`
- `apps/web/src/components/SitesBulkEdit.tsx`
- `apps/web/src/components/SplitNewButton.tsx`
- `apps/web/src/components/StepUp.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/TableStandard.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/TempPassword.tsx`
- `apps/web/src/components/TemplateChanges.tsx`
- `apps/web/src/components/TemplateExportMenu.tsx`
- `apps/web/src/components/TemplateUploadDialog.tsx`
- `apps/web/src/components/Tip.tsx`
- `apps/web/src/components/Toast.tsx`
- `apps/web/src/components/UnifiedFilter.tsx`
- `apps/web/src/components/logs/FieldHistory.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/lib/unsavedGuard.tsx`
- `apps/web/src/pages/Inbox.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/dashboardPipelineFlow.css`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/library/MediaCompare.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/studio/Studio.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
- `apps/web/src/styles/appearance.css`
- `apps/web/src/styles/index.css`
- `apps/web/src/styles/motion.css`
- `apps/web/tailwind.config.js`
- and 2 more
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/lib/motionTokensCoverage.test.ts`
- `apps/web/src/styles/motionRoles.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-motion-duration-sweep.md`
- `docs/changelog-fragments/2026-12-03-motion-levels.md`
