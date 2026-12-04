# R3-20: the on_target_void policy of the declared register links

Spec note for PR #1256, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-20: the on_target_void policy of the declared register links
- Base branch: `main`
- Size: 22 files changed, 668 insertions(+), 219 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1099_link_on_target_void.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:key/records/:id/void-link-check (`apps/api/src/registers/registers.controller.ts`)

## Contract paths added
- /registers/{register_key}/records/{record_id}/void-link-check

## Schema models added
- none

## Settings keys referenced
- links.on_target_void
- links.policy_title

## Strings added (key names)
- en (8): void_link_warn, void_link_block, toggle_title, on_target_void, policy_title, policy_allow, policy_warn, policy_block
- ar (8): void_link_warn, void_link_block, toggle_title, on_target_void, policy_title, policy_allow, policy_warn, policy_block

## Tests added
- on_target_void policy (LH-5) (`apps/api/test/r320-on-target-void.test.ts`)
- defaults to warn: the preflight lists the pointing rows and the void goes through (`apps/api/test/r320-on-target-void.test.ts`)
- refuses an unknown policy value (`apps/api/test/r320-on-target-void.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1099_link_on_target_void/migration.sql`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/registers/register-links.service.ts`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RejectDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/1099_link_on_target_void.sql`
Tests:
- `apps/api/test/r320-on-target-void.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-on-target-void.md`
