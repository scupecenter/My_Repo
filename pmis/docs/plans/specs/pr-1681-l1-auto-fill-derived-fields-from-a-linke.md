# L1: auto-fill derived fields from a linked record (re-land)

Spec note for PR #1681, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L1: auto-fill derived fields from a linked record (re-land)
- Base branch: `main`
- Size: 27 files changed, 774 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1627_link_derive.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/registers/link-derive.controller.ts`)
- PUT / (`apps/api/src/registers/link-derive.controller.ts`)
- GET /:key/link-derive/:field (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /settings/register-link-derive
- /registers/{key}/link-derive/{field}

## Schema models added
- none

## Settings keys referenced
- links.saved
- links.derive_title
- links.derive_add
- links.derive_note
- links.derive_none
- links.derive_enabled
- links.derive_toggle
- links.derive_link
- links.choose
- links.derive_from
- links.derive_to

## Strings added (key names)
- en (10): toggle_title, derive_title, derive_note, derive_none, derive_add, derive_enabled, derive_toggle, derive_link, derive_from, derive_to
- ar (10): toggle_title, derive_title, derive_note, derive_none, derive_add, derive_enabled, derive_toggle, derive_link, derive_from, derive_to

## Tests added
- auto-fill rules of the links (migration 1627) (`apps/api/test/register-links.test.ts`)
- saves a rule with a reason, refuses a bad one, and returns the values of the picked record (`apps/api/test/register-links.test.ts`)
- LinkDerivePanel (L1) (`apps/web/src/pages/settings/LinkDerivePanel.test.tsx`)
- lists the rules and switches one off with a reason, removing nothing (`apps/web/src/pages/settings/LinkDerivePanel.test.tsx`)
- says so when no rule exists yet (`apps/web/src/pages/settings/LinkDerivePanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1627_link_derive/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/registers/link-derive.controller.ts`
- `apps/api/src/registers/link-derive.schema.ts`
- `apps/api/src/registers/link-derive.service.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/registerLinks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.p4c.ts`
- `apps/web/src/mocks/handlers.registerLinks.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/LinkDerivePanel.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/1627_link_derive.sql`
Tests:
- `apps/api/test/register-links.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/LinkDerivePanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-link-derive.md`
- `docs/customer/README.md`
- `docs/reference/relations-map.md`
- `docs/specs/l1-link-derive.md`
