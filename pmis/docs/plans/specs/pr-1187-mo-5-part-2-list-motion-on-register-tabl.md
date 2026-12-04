# MO-5 part 2: list motion on register tables and wide tables

Spec note for PR #1187, extracted from the diff against its base branch (`feat/list-motion`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: MO-5 part 2: list motion on register tables and wide tables
- Base branch: `feat/list-motion`
- Size: 31 files changed, 472 insertions(+), 29 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1069_list_motion.sql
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
- lmo.title
- lmo.note
- lmo.rows
- lmo.counters
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (4): title, note, rows, counters
- ar (4): title, note, rows, counters

## Tests added
- ${locale}: list motion settings are off by default (`apps/web/e2e/list-motion.spec.ts`)
- RegisterGrid list motion (MO-5 part 2) (`apps/web/src/components/RegisterGrid.test.tsx`)
- marks every row with its record id so the rows can glide, inside a tbody (`apps/web/src/components/RegisterGrid.test.tsx`)
- list motion (MO-5) (`apps/web/src/components/listMotion.test.tsx`)
- does nothing while the setting is off (`apps/web/src/components/listMotion.test.tsx`)
- animates a new row when the setting is on, and not when motion is reduced (`apps/web/src/components/listMotion.test.tsx`)
- never changes the text of a figure (`apps/web/src/components/listMotion.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1069_list_motion/migration.sql`
- `apps/web/src/api/listMotion.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/ListMotion.tsx`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/components/WideTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Inbox.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/dashboardBits.tsx`
- `apps/web/src/pages/settings/ListMotionSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1069_list_motion.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/list-motion.spec.ts`
- `apps/web/src/components/RegisterGrid.test.tsx`
- `apps/web/src/components/listMotion.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-list-motion.md`
- `docs/changelog-fragments/2026-12-03-mo5-list-motion.md`
- `docs/customer/README.md`
- `docs/customer/list-motion.md`
- `docs/reference/relations-map.md`
