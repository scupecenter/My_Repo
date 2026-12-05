# feat(automation): weekly data-completeness reminder and default idle rules (3800)

Spec note for PR #1985, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(automation): weekly data-completeness reminder and default idle rules (3800)
- Base branch: `main`
- Size: 20 files changed, 1057 insertions(+), 221 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3800_alert_defaults.sql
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
- en (4): when_data_gaps, kind_data_gaps, kind_data_gaps_help, min_sites
- ar (4): when_data_gaps, kind_data_gaps, kind_data_gaps_help, min_sites

## Tests added
- alert defaults (3800) (`apps/api/test/alert-defaults.test.ts`)
- validates data_gaps params: only min_sites, 1..100000 (`apps/api/test/alert-defaults.test.ts`)
- puts the default rules in place once, as ordinary rules that stay switched off when an admin turns them off (`apps/api/test/alert-defaults.test.ts`)
- lists the data_gaps kind and its template (`apps/api/test/alert-defaults.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3800_alert_defaults/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `contracts/openapi.yaml`
- `db/sql/3800_alert_defaults.sql`
Tests:
- `apps/api/test/alert-defaults.test.ts`
- `apps/api/test/alert-rules-api.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-alert-data-gaps.md`
- `docs/changelog-fragments/2026-12-03-alert-defaults.md`
- `docs/customer/README.md`
- `docs/customer/automation-centre.md`
