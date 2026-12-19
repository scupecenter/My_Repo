# WH-29 item A: OFF-by-default switch for the Recently removed index (contract 0.15.1603, migration 1603)

Spec note for PR #1654, extracted from the diff against its base branch (`feat/wh29-automation-overview`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-29 item A: OFF-by-default switch for the Recently removed index (contract 0.15.1603, migration 1603)
- Base branch: `feat/wh29-automation-overview`
- Size: 19 files changed, 507 insertions(+), 168 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1603_recently_removed_switch.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT / (`apps/api/src/settings/recently-removed.controller.ts`)

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (13): note, off_note, enable, disable, enable_note, disable_note, no_time, hint_matrix_cell, hint_user, hint_custom_field, hint_template, hint_alert_rule, hint_saved_view
- ar (13): note, off_note, enable, disable, enable_note, disable_note, no_time, hint_matrix_cell, hint_user, hint_custom_field, hint_template, hint_alert_rule, hint_saved_view

## Tests added
- recently removed switch (contract 0.15.1603) (`apps/api/test/recently-removed.test.ts`)
- is off by default, turns on and off through the guarded door, and audits (`apps/api/test/recently-removed.test.ts`)
- Settings, Recycle bin, Recently removed (0.15.1515, switch 0.15.1603) (`apps/web/src/pages/recycleBin.test.tsx`)
- is off by default, turns on with a reason, lists with hover hints, and turns off again (`apps/web/src/pages/recycleBin.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1603_recently_removed_switch/migration.sql`
- `apps/api/src/settings/recently-removed.controller.ts`
- `apps/api/src/settings/recently-removed.service.ts`
- `apps/web/src/api/recentlyRemoved.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `contracts/openapi.yaml`
- `db/sql/1603_recently_removed_switch.sql`
Tests:
- `apps/api/test/recently-removed.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-recently-removed-switch.md`
- `docs/ops/automation-overview.md`
- `docs/reference/relations-map.md`
