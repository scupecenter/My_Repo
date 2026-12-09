# R3-6: server-side drafts in dialogs and Settings pages (Q115)

Status (checked against main 2026-12-09): 8 of 8 points executed, 0 open.


Spec note for PR #1805, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-6: server-side drafts in dialogs and Settings pages (Q115)
- Base branch: `main`
- Size: 29 files changed, 460 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1244_unsaved_guard_pages.sql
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
- en (5): draft_found, draft_restore, draft_discard, guard_pages, guard_pages_hint
- ar (5): draft_found, draft_restore, draft_discard, guard_pages, guard_pages_hint

## Tests added
- DraftRegion (R3-6, server draft) (`apps/web/src/components/DraftRegion.test.tsx`)
- keeps what is typed on the server, offers it after a reload, restores it, and a save drops it (`apps/web/src/components/DraftRegion.test.tsx`)
- form drafts (server side, P10/Q115) (`apps/web/src/lib/formDraft.test.tsx`)
- collects text fields, never password fields, and builds a drafts-API key (`apps/web/src/lib/formDraft.test.tsx`)
- restores into a controlled input (`apps/web/src/lib/formDraft.test.tsx`)
- a dialog saves its draft on the server (never in localStorage) and offers it again (`apps/web/src/lib/formDraft.test.tsx`)
- an inline panel saves its draft on the server, shows when it was saved, offers it again with the time and restores it (`apps/web/src/lib/formDraft.test.tsx`)
- R3-6: typed names are kept as a server draft (guard area pages) and offered back after a reload (`apps/web/src/pages/IntakeReview.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1244_unsaved_guard_pages/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/DraftBar.tsx`
- `apps/web/src/components/DraftNote.tsx`
- `apps/web/src/components/DraftRegion.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/InlinePanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/formDraft.ts`
- `apps/web/src/lib/unsavedGuard.tsx`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/EmployeeId.tsx`
- `apps/web/src/pages/IntakeReview.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1244_unsaved_guard_pages.sql`
Tests:
- `apps/api/test/saved-views.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/DraftRegion.test.tsx`
- `apps/web/src/lib/formDraft.test.tsx`
- `apps/web/src/pages/IntakeReview.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-r3-6-form-drafts.md`


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Server-side drafts in dialogs and inline panels (DraftRegion, DraftBar, DraftNote, FormDialog, InlinePanel, formDraft.ts) | components/DraftRegion.tsx, DraftBar.tsx, DraftNote.tsx, lib/formDraft.ts all exist on main |
| 2 | Drafts never keep password fields and never use localStorage; offered again after reload; a save drops the draft | lib/formDraft.test.tsx; components/DraftRegion.test.tsx |
| 3 | Leave guard and server draft on area pages (EmployeeId, IntakeReview, NewSite, TemplateMapping, settings pages) | lib/unsavedGuard.tsx; pages/EmployeeId.tsx, NewSite.tsx, TemplateMapping.tsx; IntakeReview.test.tsx |
| 4 | Migration 1244_unsaved_guard_pages (ui.features guard pages) with db/sql mirror | apps/api/prisma/migrations/1244_unsaved_guard_pages |
| 5 | Settings entry in InterfaceSettings and uiFeatures.ts, mocks | pages/settings/InterfaceSettings.tsx; api/uiFeatures.ts (files touched by the PR) |
| 6 | Five EN and five AR strings (draft_found, draft_restore, draft_discard, guard_pages, guard_pages_hint) | i18n en.json and ar.json |
| 7 | Tests: DraftRegion, formDraft, IntakeReview draft, saved-views, ui-features | all test files exist on main |
| 8 | Changelog fragment 2026-12-02-r3-6-form-drafts.md | file exists on main |
