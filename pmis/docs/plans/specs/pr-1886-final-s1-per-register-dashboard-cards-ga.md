# FINAL-S1: per-register dashboard cards + gate covers card and auto-fill rules

Spec note for PR #1886, extracted from the diff against its base branch (`build/final-s1-register-gate`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-S1: per-register dashboard cards + gate covers card and auto-fill rules
- Base branch: `build/final-s1-register-gate`
- Size: 17 files changed, 458 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1981_register_dashboard_cards.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/dashboard/register-cards.controller.ts`)

## Contract paths added
- /dashboard/register-cards

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- RegisterCard (`apps/web/src/pages/dashboardRegisterCard.test.tsx`)
- shows the approved and in-progress counts of the register and links to it (`apps/web/src/pages/dashboardRegisterCard.test.tsx`)
- shows the not-available note when the register is left out of the answer (`apps/web/src/pages/dashboardRegisterCard.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1981_register_dashboard_cards/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/register-cards.controller.ts`
- `apps/api/src/dashboard/register-cards.service.ts`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardRegisterCard.tsx`
- `contracts/openapi.yaml`
- `db/sql/1981_register_dashboard_cards.sql`
Tests:
- `apps/api/test/fixtures/new-register-gate-baseline.json`
- `apps/api/test/new-register-gate.test.ts`
- `apps/web/src/pages/dashboardRegisterCard.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-register-cards-gate.md`
