# feat(motion): QuickTour and ShortcutsHelp get the dialog enter/exit (MO-1 rollout gap)

Spec note for PR #2730, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(motion): QuickTour and ShortcutsHelp get the dialog enter/exit (MO-1 rollout gap)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/AnnouncementPopup.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/EnrolCodeDialog.tsx`
- `apps/web/src/components/ExportDialog.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/MediaViewer.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/PeopleAdmin.tsx`
## Tests
- `apps/web/src/styles/motionRoles.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-04-mo1-centred-dialogs.md`
