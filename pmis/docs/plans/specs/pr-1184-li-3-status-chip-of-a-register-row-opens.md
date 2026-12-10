# LI-3: status chip of a register row opens the allowed steps

Spec note for PR #1184, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LI-3: status chip of a register row opens the allowed steps
- Base branch: `main`
- Size: 25 files changed, 468 insertions(+), 81 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1059_status_menu.sql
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
- stmenu.title
- stmenu.note
- stmenu.enabled
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (9): title, note, enabled, change, op_submit, op_review, op_approve, op_reject, reject_title
- ar (9): title, note, enabled, change, op_submit, op_review, op_approve, op_reject, reject_title

## Tests added
- ${locale}: status menu setting is off by default (`apps/web/e2e/status-menu.spec.ts`)
- status menu on a register row (LI-3) (`apps/web/src/components/statusMenu.test.tsx`)
- is the plain chip while the setting is off (`apps/web/src/components/statusMenu.test.tsx`)
- lists only the allowed steps and runs the existing submit (`apps/web/src/components/statusMenu.test.tsx`)
- shows the plain chip when nothing is allowed (`apps/web/src/components/statusMenu.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1059_status_menu/migration.sql`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/statusMenu.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/StatusMenu.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/StatusMenuSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1059_status_menu.sql`
Tests:
- `apps/api/test/templates-p3.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/status-menu.spec.ts`
- `apps/web/src/components/statusMenu.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-status-menu.md`
- `docs/customer/README.md`
- `docs/customer/status-menu.md`
- `docs/reference/relations-map.md`
