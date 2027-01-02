# R3-6: server-side drafts in dialogs and Settings pages (Q115)

Spec note for PR #1805, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-6: server-side drafts in dialogs and Settings pages (Q115)
- Base branch: `main`
- Size: 29 files changed, 460 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021649_unsaved_guard_pages.sql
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
- `apps/api/prisma/migrations/202701021649_unsaved_guard_pages/migration.sql`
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
- `db/sql/202701021649_unsaved_guard_pages.sql`
Tests:
- `apps/api/test/saved-views.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/DraftRegion.test.tsx`
- `apps/web/src/lib/formDraft.test.tsx`
- `apps/web/src/pages/IntakeReview.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-r3-6-form-drafts.md`
