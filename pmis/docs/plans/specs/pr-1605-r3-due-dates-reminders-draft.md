# R3 Due dates reminders (draft)

Spec note for PR #1605, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3 Due dates reminders (draft)
- Base branch: `main`
- Size: 15 files changed, 510 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 9885_due_date_alerts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (13): t_due_date, title, note, enabled, enabled_hint, lead, lead_bad, sources, snag, issue, risk, meeting_action, document
- ar (13): t_due_date, title, note, enabled, enabled_hint, lead, lead_bad, sources, snag, issue, risk, meeting_action, document

## Tests added
- the due_dates section (9885): seeded off, checked, closed, saved on its own and put back; the function does nothing while it is off (`apps/api/test/ui-features.test.ts`)
- Due dates tab (`apps/web/src/pages/dueDates.test.tsx`)
- is off by default (`apps/web/src/pages/dueDates.test.tsx`)
- reads the lead days and rejects bad ones (`apps/web/src/pages/dueDates.test.tsx`)
- shows the switch off, turning it on opens the days, a bad value blocks the save (`apps/web/src/pages/dueDates.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/9885_due_date_alerts/migration.sql`
- `apps/web/src/api/dueDates.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/notificationTitle.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/DueDatesTab.tsx`
- `contracts/openapi.yaml`
- `db/sql/9885_due_date_alerts.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/dueDates.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-due-dates.md`
