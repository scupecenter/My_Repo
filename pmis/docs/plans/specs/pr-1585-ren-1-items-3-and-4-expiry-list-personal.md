# REN-1 items 3 and 4: Expiry list, personal saved views, CSV of the view

Status (checked against main 2026-12-09): 5 of 6 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- CSV of the view: not verified in code


Spec note for PR #1585, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: REN-1 items 3 and 4: Expiry list, personal saved views, CSV of the view
- Base branch: `main`
- Size: 12 files changed, 532 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 4730_ren_expiry_radar_warehouse.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- radar.list_register
- radar.list_record
- radar.list_field
- radar.list_date
- radar.list_days
- radar.list_overdue
- radar.list_in
- radar.list_title
- radar.list_hint
- radar.list_empty
- radar.list_status
- radar.list_s_due
- radar.list_s_overdue
- radar.list_s_all
- radar.list_all_registers
- radar.list_trunc
- radar.list_skipped

## Strings added (key names)
- en (17): list_title, list_hint, list_register, list_record, list_field, list_date, list_days, list_overdue, list_in, list_empty, list_status, list_s_due, list_s_overdue, list_s_all, list_all_registers, list_trunc, list_skipped
- ar (17): list_title, list_hint, list_register, list_record, list_field, list_date, list_days, list_overdue, list_in, list_empty, list_status, list_s_due, list_s_overdue, list_s_all, list_all_registers, list_trunc, list_skipped

## Tests added
- expiry list (`apps/web/src/pages/settings/expiryRadar.test.tsx`)
- counts days in the project time zone (`apps/web/src/pages/settings/expiryRadar.test.tsx`)
- shows the list section with its filters and saved views bar (`apps/web/src/pages/settings/expiryRadar.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/4730_ren_expiry_radar_warehouse/migration.sql`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/ExpiryList.tsx`
- `apps/web/src/pages/settings/ExpiryRadar.tsx`
- `db/sql/4730_ren_expiry_radar_warehouse.sql`
Tests:
- `apps/web/src/pages/settings/expiryRadar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-expiry-list.md`
- `docs/customer/README.md`

## Done (verified 2026-12-09)

- Expiry list section with filters: web pages/settings/ExpiryList.tsx, ExpiryRadar.tsx
- Personal saved views bar: expiryRadar.test.tsx
- Migration 4730 and mirror: db/sql/4730_ren_expiry_radar_warehouse.sql
- Tests (counts days in project time zone, shows list): web pages/settings/expiryRadar.test.tsx
- Docs fragment: docs/changelog-fragments/2026-12-01-expiry-list.md
