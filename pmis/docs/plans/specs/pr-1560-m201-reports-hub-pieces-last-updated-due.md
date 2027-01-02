# m201: reports hub pieces (last-updated, due dates, totals row, private notes)

Spec note for PR #1560, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: m201: reports hub pieces (last-updated, due dates, totals row, private notes)
- Base branch: `main`
- Size: 39 files changed, 1058 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021228_private_notes.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /me/private-notes/:type/:id (`apps/api/src/private-notes/private-notes.controller.ts`)
- PUT /me/private-notes/:type/:id (`apps/api/src/private-notes/private-notes.controller.ts`)

## Contract paths added
- /me/private-notes/{entity_type}/{entity_id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (15): title, tip, hint, has, save, saved, failed, extra_last_updated, extra_last_updated_hint, extra_relative_due, extra_relative_due_hint, extra_totals_row, extra_totals_row_hint, extra_private_notes, extra_private_notes_hint
- ar (15): title, tip, hint, has, save, saved, failed, extra_last_updated, extra_last_updated_hint, extra_relative_due, extra_relative_due_hint, extra_totals_row, extra_totals_row_hint, extra_private_notes, extra_private_notes_hint

## Tests added
- private notes (`apps/api/test/private-notes.test.ts`)
- starts empty, saves, reads back, and clears without deleting the row (`apps/api/test/private-notes.test.ts`)
- is private: another account and a System Admin see an empty note and cannot change mine (`apps/api/test/private-notes.test.ts`)
- refuses a record that does not exist, a wrong kind, a long note and an unknown field (`apps/api/test/private-notes.test.ts`)
- the database never lets the app role read the table directly (`apps/api/test/private-notes.test.ts`)
- register grid totals row (${c.locale}, ${c.w}px) (`apps/web/e2e/column-totals.spec.ts`)
- last updated and refresh (${c.locale}, ${c.w}px) (`apps/web/e2e/last-updated.spec.ts`)
- private note (${c.locale}, ${c.w}px) (`apps/web/e2e/private-notes.spec.ts`)
- relative due date (${c.locale}, ${c.w}px) (`apps/web/e2e/relative-due.spec.ts`)
- computeTotal (`apps/web/src/components/ColumnTotals.test.tsx`)
- sum, average, count, min and max skip the empty cells (`apps/web/src/components/ColumnTotals.test.tsx`)
- has no figure when nothing is filled, except a sum of 0 and a count of 0 (`apps/web/src/components/ColumnTotals.test.tsx`)
- totals row in the grid (`apps/web/src/components/ColumnTotals.test.tsx`)
- shows the sum under the numeric column only, lets the person pick the function and remembers it (`apps/web/src/components/ColumnTotals.test.tsx`)
- is absent without a numeric column, without the prop, and when switched off (`apps/web/src/components/ColumnTotals.test.tsx`)
- ageText (`apps/web/src/components/LastUpdated.test.tsx`)
- says just now under 45 s, then minutes, hours and days, in the language (`apps/web/src/components/LastUpdated.test.tsx`)
- LastUpdated (`apps/web/src/components/LastUpdated.test.tsx`)
- ignores background queries when it dates the page, shows the note and refetches on the button (`apps/web/src/components/LastUpdated.test.tsx`)
- shows nothing with no page data, and nothing when switched off (`apps/web/src/components/LastUpdated.test.tsx`)
- relative due dates (`apps/web/src/components/RelDue.test.tsx`)
- counts calendar days, even late in the evening (`apps/web/src/components/RelDue.test.tsx`)
- colours: overdue red, today to 2 days amber, a week blue, later quiet (`apps/web/src/components/RelDue.test.tsx`)
- says it in the language (`apps/web/src/components/RelDue.test.tsx`)
- shows the chip with its tone, hides for a finished task, a bad date and when switched off (`apps/web/src/components/RelDue.test.tsx`)
- private note panel (`apps/web/src/pages/PrivateNote.test.tsx`)
- opens, saves the text and shows that the record has a note (`apps/web/src/pages/PrivateNote.test.tsx`)
- is gone when the person switches it off (`apps/web/src/pages/PrivateNote.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021228_private_notes/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/private-notes/private-notes.controller.ts`
- `apps/api/src/private-notes/private-notes.service.ts`
- `apps/web/src/api/privateNotes.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DrawerFrame.tsx`
- `apps/web/src/components/LastUpdated.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/PrivateNotePanel.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/components/RelDue.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/columnTotals.ts`
- `apps/web/src/lib/relativeDue.ts`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021228_private_notes.sql`
Tests:
- `apps/api/test/private-notes.test.ts`
- `apps/web/e2e/column-totals.spec.ts`
- `apps/web/e2e/last-updated.spec.ts`
- `apps/web/e2e/private-notes.spec.ts`
- `apps/web/e2e/relative-due.spec.ts`
- `apps/web/src/components/ColumnTotals.test.tsx`
- `apps/web/src/components/LastUpdated.test.tsx`
- `apps/web/src/components/RelDue.test.tsx`
- `apps/web/src/pages/PrivateNote.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-reports-hub-pieces.md`
- `docs/customer/display-extras.md`
