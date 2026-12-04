# FR-6 step 3: record locks and column locks (1116, 1117)

Spec note for PR #1831, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-6 step 3: record locks and column locks (1116, 1117)
- Base branch: `main`
- Size: 39 files changed, 1933 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1116_record_locks.sql, 1117_record_column_locks.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/record-locks (`apps/api/src/relations/record-locks.controller.ts`)
- PUT /settings/record-locks (`apps/api/src/relations/record-locks.controller.ts`)
- GET /settings/record-locks/columns (`apps/api/src/relations/record-locks.controller.ts`)
- PUT /settings/record-locks/columns (`apps/api/src/relations/record-locks.controller.ts`)
- GET /entities/:kind/:id/lock (`apps/api/src/relations/record-locks.controller.ts`)
- PUT /entities/:kind/:id/lock (`apps/api/src/relations/record-locks.controller.ts`)

## Contract paths added
- /settings/record-locks
- /settings/record-locks/columns
- /entities/{kind}/{id}/lock

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (29): section_registers_record-locks, title, note, enabled, kinds, kind_site, kind_company, kind_task, kind_snag, kind_document, confirm_note, lock, unlock, locked_badge, lock_title, unlock_title, lock_note, unlock_note, columns_title, columns_note, columns_none, column_kind, column_name, column_add, column_unlock
- ar (29): section_registers_record-locks, title, note, enabled, kinds, kind_site, kind_company, kind_task, kind_snag, kind_document, confirm_note, lock, unlock, locked_badge, lock_title, unlock_title, lock_note, unlock_note, columns_title, columns_note, columns_none, column_kind, column_name, column_add, column_unlock

## Tests added
- record lock guard (`apps/api/test/record-lock-guard.test.ts`)
- refuses nothing while the switch is off, even for a locked record (`apps/api/test/record-lock-guard.test.ts`)
- refuses a non-admin writer of a locked record with register_locked while the switch is on, and nobody else (`apps/api/test/record-lock-guard.test.ts`)
- does not refuse a kind that is left out in Settings (`apps/api/test/record-lock-guard.test.ts`)
- keeps the lock functions and the table behind the System Admin: no direct grant, no lock by anyone else, a reason is required, an audit row is written (`apps/api/test/record-lock-guard.test.ts`)
- column locks (1117) (`apps/api/test/record-lock-guard.test.ts`)
- refuses a change of a locked column for a non-admin only while the switch is on, on every record of the kind, and leaves other columns open (`apps/api/test/record-lock-guard.test.ts`)
- is System Admin only, needs a real column and a reason, writes an audit row and has no direct grant (`apps/api/test/record-lock-guard.test.ts`)
- RecordLockButton (`apps/web/src/components/RecordLockButton.test.tsx`)
- is hidden while the switch is off, then locks and unlocks a record with a reason (`apps/web/src/components/RecordLockButton.test.tsx`)
- FR-6 step 3: locks on records of the catalogue kinds (draft, off by default) (`apps/web/src/pages/settingsScreens.test.tsx`)
- is off until an admin switches it on with step-up; then a record is locked and unlocked with a reason (`apps/web/src/pages/settingsScreens.test.tsx`)
- locks and unlocks one column of a kind with a reason and step-up (0.15.1117) (`apps/web/src/pages/settingsScreens.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1116_record_locks/migration.sql`
- `apps/api/prisma/migrations/1117_record_column_locks/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/relations/record-locks.controller.ts`
- `apps/api/src/relations/record-locks.service.ts`
- `apps/web/src/api/recordLocks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RecordLockButton.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/RecordLocksSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1116_record_locks.sql`
- `db/sql/1117_record_column_locks.sql`
- `db/sql/app_grants.sql`
- `tools/rls-allowlist.txt`
Tests:
- `apps/api/test/record-lock-guard.test.ts`
- `apps/web/src/components/RecordLockButton.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
- `tests/db-security/cases/F5_grants_rls_inventory.sql`
Docs:
- `docs/changelog-fragments/2026-12-01-record-column-locks.md`
- `docs/changelog-fragments/2026-12-01-record-lock-buttons.md`
- `docs/changelog-fragments/2026-12-01-record-lock-guard-test.md`
- `docs/changelog-fragments/2026-12-01-record-locks.md`
- `docs/ops/data-reset.md`
- `docs/ops/record-locks.md`
