# feat(alerts): date alert can also fire for overdue dates (m048, migration 2000)

Spec note for PR #1867, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(alerts): date alert can also fire for overdue dates (m048, migration 2000)
- Base branch: `main`
- Size: 12 files changed, 156 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2000_alert_date_overdue.sql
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
- en (2): overdue_days, overdue_days_hint
- ar (2): overdue_days, overdue_days_hint

## Tests added
- date_approaching overdue_days (2000) (`apps/api/test/alert-rules.test.ts`)
- validates overdue_days 0..365 (`apps/api/test/alert-rules.test.ts`)
- fires once for dates up to overdue_days in the past, not for older or later-than-days_before dates, and a rule without it still skips past dates (`apps/api/test/alert-rules.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2000_alert_date_overdue/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `contracts/openapi.yaml`
- `db/sql/2000_alert_date_overdue.sql`
Tests:
- `apps/api/test/alert-rules.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-date-overdue.md`
