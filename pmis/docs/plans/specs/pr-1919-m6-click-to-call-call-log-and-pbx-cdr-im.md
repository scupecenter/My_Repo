# M6: click-to-call, call log and PBX CDR import (migration 2210)

Spec note for PR #1919, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M6: click-to-call, call log and PBX CDR import (migration 2210)
- Base branch: `main`
- Size: 36 files changed, 3034 insertions(+), 369 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2210_voip_call_logs.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /voip/module (`apps/api/src/voip/voip.controller.ts`)
- PUT /voip/module (`apps/api/src/voip/voip.controller.ts`)
- GET /voip/cdr (`apps/api/src/voip/voip.controller.ts`)
- PUT /voip/cdr (`apps/api/src/voip/voip.controller.ts`)
- POST /voip/cdr/token (`apps/api/src/voip/voip.controller.ts`)
- GET /voip/calls (`apps/api/src/voip/voip.controller.ts`)
- POST /voip/calls (`apps/api/src/voip/voip.controller.ts`)
- POST /integrations/cdr (`apps/api/src/voip/voip.controller.ts`)

## Contract paths added
- /voip/module
- /voip/cdr
- /voip/cdr/token
- /voip/calls
- /integrations/cdr

## Schema models added
- none

## Settings keys referenced
- voip.reason

## Strings added (key names)
- en (158): incidents, calls, link_failed, expand, step_role, step_role_note, step_profile, step_profile_note, step_scope, step_scope_note, step_result, step_result_note, pick_person, pick_module, any_region, section_sla_scope-flags, tab_calls, section_calls_module, section_calls_cdr, csv, note, pdf, note_hint, drill, label
- ar (158): incidents, calls, link_failed, expand, step_role, step_role_note, step_profile, step_profile_note, step_scope, step_scope_note, step_result, step_result_note, pick_person, pick_module, any_region, section_sla_scope-flags, tab_calls, section_calls_module, section_calls_cdr, csv, note, pdf, note_hint, drill, label

## Tests added
- voip module and call log (2210) (`apps/api/test/voip-call-logs.test.ts`)
- is off by default, the doors refuse, and the switch needs reason, step-up and version (`apps/api/test/voip-call-logs.test.ts`)
- turns on with step-up, keeps CDR off until the token exists, and audits (`apps/api/test/voip-call-logs.test.ts`)
- refuses a user who is not a System Admin (`apps/api/test/voip-call-logs.test.ts`)
- Calls page (`apps/web/src/pages/calls/CallsPage.test.tsx`)
- lists the call log with click-to-call links (`apps/web/src/pages/calls/CallsPage.test.tsx`)
- logs a manual call (`apps/web/src/pages/calls/CallsPage.test.tsx`)
- builds tel: and sip: links (`apps/web/src/pages/calls/CallsPage.test.tsx`)
- VoIP settings (`apps/web/src/pages/settings/VoipSettings.test.tsx`)
- turns the module off with a reason (`apps/web/src/pages/settings/VoipSettings.test.tsx`)
- regenerates the CDR token and shows it once (`apps/web/src/pages/settings/VoipSettings.test.tsx`)
- has the 12 one-word tabs of the plan plus the F20 dashboard tab and the Access tab (`apps/web/src/pages/settingsRedirects.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2210_voip_call_logs/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/voip/voip.controller.ts`
- `apps/api/src/voip/voip.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/voip.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/icons.ts`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.voip.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/calls/CallsPage.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/VoipSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/2210_voip_call_logs.sql`
Tests:
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/voip-call-logs.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/calls/CallsPage.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/VoipSettings.test.tsx`
- `apps/web/src/pages/settingsRedirects.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-calls.md`
- `docs/spec/2210-voip-call-logs.md`
