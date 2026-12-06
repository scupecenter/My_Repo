# T3: automation builder off by default, caps and log keep time (migration 1778)

Spec note for PR #1789, extracted from the diff against its base branch (`feat/automation-adapters`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: T3: automation builder off by default, caps and log keep time (migration 1778)
- Base branch: `feat/automation-adapters`
- Size: 20 files changed, 585 insertions(+), 67 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1778_automation_builder_gate.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/automation-builder (`apps/api/src/settings/automation-rules.controller.ts`)
- PUT /settings/automation-builder (`apps/api/src/settings/automation-rules.controller.ts`)

## Contract paths added
- /settings/automation-builder

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (10): builderTitle, builderOff, builderOn, builderSwitch, maxRules, maxClauses, keepDays, builderSave, builderSaved, hourly
- ar (10): builderTitle, builderOff, builderOn, builderSwitch, maxRules, maxClauses, keepDays, builderSave, builderSaved, hourly

## Tests added
- refuses a save and a preview with 409 conflict while the builder is off (`apps/api/test/automation-rules.test.ts`)
- reads the switch for a System Admin only, never deletes log rows, and validates the switch input (`apps/api/test/automation-rules.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1778_automation_builder_gate/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/automation-rules.controller.ts`
- `apps/api/src/settings/automation-rules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.automationRules.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AutomationRules.tsx`
- `contracts/openapi.yaml`
- `db/sql/1778_automation_builder_gate.sql`
Tests:
- `apps/api/test/automation-rules.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/AutomationRules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-automation-builder-gate.md`
- `docs/reference/relations-map.md`
