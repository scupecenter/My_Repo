# feat(automation): weekly data-completeness reminder (data_gaps kind) and default alert rules (1990)

Spec note for PR #1846, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(automation): weekly data-completeness reminder (data_gaps kind) and default alert rules (1990)
- Base branch: `main`
- Size: 17 files changed, 408 insertions(+), 16 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1990_alert_defaults.sql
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
- en (6): when_data_gaps, kind_data_gaps, kind_data_gaps_help, kind_link_orphans, kind_link_orphans_help, min_sites
- ar (6): when_data_gaps, kind_data_gaps, kind_data_gaps_help, kind_link_orphans, kind_link_orphans_help, min_sites

## Tests added
- alert defaults (1990) (`apps/api/test/alert-defaults.test.ts`)
- validates data_gaps params: only min_sites, 1..100000 (`apps/api/test/alert-defaults.test.ts`)
- puts the default rules in place once, as ordinary rules that stay switched off when an admin turns them off (`apps/api/test/alert-defaults.test.ts`)
- lists the data_gaps kind and its template (`apps/api/test/alert-defaults.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1990_alert_defaults/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `contracts/openapi.yaml`
- `db/sql/1990_alert_defaults.sql`
Tests:
- `apps/api/test/alert-defaults.test.ts`
- `apps/api/test/alert-rules-api.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-alert-data-gaps.md`
- `docs/customer/README.md`
- `docs/customer/automation-centre.md`
