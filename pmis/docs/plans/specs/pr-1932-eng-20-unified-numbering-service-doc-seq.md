# ENG-20: unified numbering service (doc_sequence, record_code, site_code) - default OFF

Spec note for PR #1932, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-20: unified numbering service (doc_sequence, record_code, site_code) - default OFF
- Base branch: `main`
- Size: 20 files changed, 940 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2920_unified_numbering.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /module (`apps/api/src/warehouse/warehouse.controller.ts`)
- PUT /module (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /number-sequences/module

## Schema models added
- none

## Settings keys referenced
- seq.module_title
- seq.module_note
- seq.module_on
- seq.module_off
- common.edit
- settings.audited
- seq.module_enabled
- seq.module_help

## Strings added (key names)
- en (7): region_code, module_title, module_note, module_on, module_off, module_enabled, module_help
- ar (7): region_code, module_title, module_note, module_on, module_off, module_enabled, module_help

## Tests added
- the unified numbering module (ENG-20, 2920) (`apps/api/test/warehouse-p7.test.ts`)
- is off by default, changes with System Admin + reason + If-Match, audits, and the engine mints (`apps/api/test/warehouse-p7.test.ts`)
- shows the unified numbering switch and lets the admin turn it on with a reason (`apps/web/src/pages/settings/NumberSequences.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2920_unified_numbering/migration.sql`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/web/src/api/numberSequences.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `contracts/openapi.yaml`
- `db/sql/2920_unified_numbering.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/warehouse-p7.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/NumberSequences.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-unified-numbering.md`
- `docs/spec/2920-unified-numbering.md`
