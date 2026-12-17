# feat(warehouse): preferred supplier on the draft purchase request (WH-10, migration 1598)

Spec note for PR #1638, extracted from the diff against its base branch (`feat/wh10-item-suppliers`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): preferred supplier on the draft purchase request (WH-10, migration 1598)
- Base branch: `feat/wh10-item-suppliers`
- Size: 13 files changed (prepared on main 0b9d15be653d in wave11 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1598_wh_vendor_line.sql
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
- en (2): vendor_line, vendor_line_help
- ar (2): vendor_line, vendor_line_help

## Tests added
- stock_below_reorder vendor_line param (1598) (`apps/api/test/alert-rules.test.ts`)
- accepts vendor_line only as a boolean and names the preferred supplier in the prefilled remark only when it is on (`apps/api/test/alert-rules.test.ts`)
- Settings, alert rules, vendor line (`apps/web/src/pages/settings/AlertRules.test.tsx`)
- shows the vendor line choice only after the prefilled purchase request is ticked, off by default (`apps/web/src/pages/settings/AlertRules.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1598_wh_vendor_line/migration.sql`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `contracts/openapi.yaml`
- `db/sql/1598_wh_vendor_line.sql`
Tests:
- `apps/api/test/alert-rules.test.ts`
- `apps/web/src/pages/settings/AlertRules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-vendor-line.md`
- `docs/spec/warehouse-vendor-line.md`
