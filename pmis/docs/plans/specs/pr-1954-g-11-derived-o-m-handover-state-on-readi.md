# G-11: derived O&M handover state on Readiness & Handover (switch off by default)

Spec note for PR #1954, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: G-11: derived O&M handover state on Readiness & Handover (switch off by default)
- Base branch: `main`
- Size: 17 files changed, 666 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3330_om_handover_state.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/om-handover (`apps/api/src/settings/om-handover.controller.ts`)
- PUT /settings/om-handover (`apps/api/src/settings/om-handover.controller.ts`)

## Contract paths added
- /settings/om-handover

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (6): om_handover_title, om_handover_note, om_handover_on, om_handover_off, om_handover_turn_on, om_handover_turn_off
- ar (6): om_handover_title, om_handover_note, om_handover_on, om_handover_off, om_handover_turn_on, om_handover_turn_off

## Tests added
- O&M handover state (migration 3330) (`apps/api/test/om-handover.test.ts`)
- derives the state with the stated precedence (`apps/api/test/om-handover.test.ts`)
- is off by default, switches for a System Admin with reason and If-Match, audits, and flips the fields and the Master column (`apps/api/test/om-handover.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3330_om_handover_state/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/om-handover.controller.ts`
- `apps/api/src/settings/om-handover.service.ts`
- `apps/web/src/api/omHandover.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3330_om_handover_state.sql`
Tests:
- `apps/api/test/om-handover.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-om-handover-state.md`
- `docs/spec/om-handover-state.md`
