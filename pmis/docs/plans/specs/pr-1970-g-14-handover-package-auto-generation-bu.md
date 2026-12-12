# G-14: handover package auto-generation (built: migration 3621-3639, runner, settings, package panel)

Spec note for PR #1970, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: G-14: handover package auto-generation (built: migration 3621-3639, runner, settings, package panel)
- Base branch: `main`
- Size: 29 files changed, 1608 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3621_handover_autogen.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/handover-autogen (`apps/api/src/library/handover.controller.ts`)
- PUT /settings/handover-autogen (`apps/api/src/library/handover.controller.ts`)
- GET /library/handover/:siteId (`apps/api/src/library/handover.controller.ts`)
- PUT /library/generated/:id/edit (`apps/api/src/library/handover.controller.ts`)

## Contract paths added
- /settings/handover-autogen
- /library/handover/{site_id}
- /library/generated/{doc_id}/edit

## Schema models added
- none

## Settings keys referenced
- handover.title
- handover.note
- handover.enabled
- handover.since
- handover.on
- handover.on_task_close
- handover.on_movement_posted
- common.remove
- handover.pending
- handover.generated
- handover.empty
- handover.add
- common.save
- settings.audited
- handover.confirm
- handover.state_on
- handover.state_off

## Strings added (key names)
- en (29): title, note, enabled, since, on, on_task_close, on_movement_posted, add, empty, tpl_approved, tpl_draft, tpl_retired, tpl_missing, pending, generated, confirm, state_on, state_off, package_title, package_note, package_empty, auto, edited, voided, print
- ar (29): title, note, enabled, since, on, on_task_close, on_movement_posted, add, empty, tpl_approved, tpl_draft, tpl_retired, tpl_missing, pending, generated, confirm, state_on, state_off, package_title, package_note, package_empty, auto, edited, voided, print

## Tests added
- handover runner (G-14) (`apps/api/test/handover-autogen-run.test.ts`)
- does nothing while the switch is off (`apps/api/test/handover-autogen-run.test.ts`)
- skips a template that is not approved (`apps/api/test/handover-autogen-run.test.ts`)
- generates once for an approved template and a closed task, and a second run writes nothing (`apps/api/test/handover-autogen-run.test.ts`)
- keeps a manual edit across later runs (`apps/api/test/handover-autogen-run.test.ts`)
- does not rebuild a voided copy: starting over is a manual regenerate (`apps/api/test/handover-autogen-run.test.ts`)
- handover auto-generation (3621) (`apps/api/test/handover-autogen.test.ts`)
- is off by default with no rules (`apps/api/test/handover-autogen.test.ts`)
- only an administrator changes it, and a reason is needed (`apps/api/test/handover-autogen.test.ts`)
- Handover auto-generation switch (G-14) (`apps/web/src/pages/settings/HandoverAutogenCard.test.tsx`)
- is off by default; switching it on asks for a reason (`apps/web/src/pages/settings/HandoverAutogenCard.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3621_handover_autogen/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/library/handover.controller.ts`
- `apps/api/src/library/handover.service.ts`
- `apps/web/src/api/handover.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/library/HandoverPackage.tsx`
- `apps/web/src/pages/settings/HandoverAutogenCard.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3621_handover_autogen.sql`
Tests:
- `apps/api/test/handover-autogen-run.test.ts`
- `apps/api/test/handover-autogen.test.ts`
- `apps/web/src/lib/unsavedGuardCoverage.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/HandoverAutogenCard.test.tsx`
- `tests/db-security/cases/G14_handover_autogen.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-handover-package.md`
- `docs/customer/handover-package-autogen.md`
- `docs/spec/3620-handover-package.md`
