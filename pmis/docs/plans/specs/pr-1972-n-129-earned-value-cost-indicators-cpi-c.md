# N-129: earned value cost indicators CPI/CV beside the SPI

Spec note for PR #1972, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-129: earned value cost indicators CPI/CV beside the SPI
- Base branch: `main`
- Size: 24 files changed, 985 insertions(+), 16 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3180_evm_cpi_cv.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/dashboard/dashboard-evm.controller.ts`)
- PUT / (`apps/api/src/dashboard/dashboard-evm.controller.ts`)

## Contract paths added
- /settings/dashboard-evm

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (7): evm_title, evm_note, evm_enabled, evm_readonly, evm_confirm_on, evm_confirm_off, evm_save
- ar (7): evm_title, evm_note, evm_enabled, evm_readonly, evm_confirm_on, evm_confirm_off, evm_save

## Tests added
- N-129 earned value cost indicators (contract 0.15.3180) (`apps/api/test/evm-cpi-cv.test.ts`)
- the switch doors: read by all, admin-only write with reason, If-Match and a state change (`apps/api/test/evm-cpi-cv.test.ts`)
- the catalogue always lists the two codes; the counters list them only while the switch is on (`apps/api/test/evm-cpi-cv.test.ts`)
- computes EV from the budget and the project-wide progress; CPI stays null without actual cost (`apps/api/test/evm-cpi-cv.test.ts`)
- EVM switch in Settings > Dashboard (N-129, off by default) (`apps/web/src/pages/dashboardEvm.test.tsx`)
- is registered, off by default, and the toggle arms the save (`apps/web/src/pages/dashboardEvm.test.tsx`)
- counters card: the new KPI units (ratio, money) (`apps/web/src/pages/dashboardEvm.test.tsx`)
- shows the index with two decimals and the variance grouped, and keeps the other units (`apps/web/src/pages/dashboardEvm.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3180_evm_cpi_cv/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/dashboard-evm.controller.ts`
- `apps/api/src/dashboard/dashboard-evm.service.ts`
- `apps/api/src/dashboard/dashboard-extras.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/EvmPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/3180_evm_cpi_cv.sql`
Tests:
- `apps/api/test/evm-cpi-cv.test.ts`
- `apps/web/src/pages/dashboardEvm.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/n129-evm-cpi-cv.md`
- `docs/specs/n129-evm-cpi-cv.md`
