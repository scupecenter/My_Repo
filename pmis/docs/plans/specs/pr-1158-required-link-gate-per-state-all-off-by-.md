# Required-link gate per state, all off by default (LH-13)

Spec note for PR #1158, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Required-link gate per state, all off by default (LH-13)
- Base branch: `main`
- Size: 18 files changed (prepared on main 7f1339dace3b in wave11 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1109_register_link_required_states.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- links.required_in
- links.gate_title

## Strings added (key names)
- en (6): toggle_title, required_in, gate_title, state_in_review, state_in_approval, state_approved
- ar (6): toggle_title, required_in, gate_title, state_in_review, state_in_approval, state_approved

## Tests added
- required-link gate per state (1109): off by default, switched on per link and state, refuses entering the state without the link (`apps/api/test/link-catalogue.test.ts`)
- has one gate switch per link and state, all off, and switches one on with a reason (1109) (`apps/web/src/pages/settings/RegisterLinksPanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1109_register_link_required_states/migration.sql`
- `apps/api/src/registers/register-links.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registerLinks.ts`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/1109_register_link_required_states.sql`
Tests:
- `apps/api/test/link-catalogue.test.ts`
- `apps/web/src/pages/settings/RegisterLinksPanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-register-link-required-gates.md`
- `docs/customer/link-extras.md`
- `docs/ops/register-link-required-gates.md`
