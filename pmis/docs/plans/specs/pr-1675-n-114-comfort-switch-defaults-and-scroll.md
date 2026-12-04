# N-114: comfort switch defaults and scroll memory (re-land)

Spec note for PR #1675, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-114: comfort switch defaults and scroll memory (re-land)
- Base branch: `main`
- Size: 32 files changed, 1894 insertions(+), 204 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1622_comfort_defaults.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/ops/comfort-defaults.controller.ts`)
- PUT / (`apps/api/src/ops/comfort-defaults.controller.ts`)

## Contract paths added
- /settings/comfort-defaults

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (13): extras_note, extra_on, extra_off, extra_default, extra_own, extra_reset, comfort_title, comfort_note, comfort_readonly, comfort_save_tip, comfort_confirm, extra_remember_scroll, extra_remember_scroll_hint
- ar (13): extras_note, extra_on, extra_off, extra_default, extra_own, extra_reset, comfort_title, comfort_note, comfort_readonly, comfort_save_tip, comfort_confirm, extra_remember_scroll, extra_remember_scroll_hint

## Tests added
- comfort defaults (1622) (`apps/api/test/comfort-defaults.test.ts`)
- is all on by default; every signed-in user reads it, only a System Admin can edit, and a signed-out caller gets 401 (`apps/api/test/comfort-defaults.test.ts`)
- checks the body, If-Match and the step-up (`apps/api/test/comfort-defaults.test.ts`)
- saves only the switches sent (audited with before and after), refuses the same values again (409), and a stale tag (412) (`apps/api/test/comfort-defaults.test.ts`)
- comfort default follows the admin setting and the own choice wins (${c.locale}, ${c.w}px) (`apps/web/e2e/comfort-defaults.spec.ts`)
- scroll position comes back after Back (${c.locale}, ${c.w}px) (`apps/web/e2e/scroll-memory.spec.ts`)
- scroll memory (`apps/web/src/components/ScrollMemory.test.tsx`)
- stores the position of a page and restores it on Back, not on a new visit (`apps/web/src/components/ScrollMemory.test.tsx`)
- does nothing when the person switched it off (`apps/web/src/components/ScrollMemory.test.tsx`)
- comfort switches: admin default and own choice (`apps/web/src/pages/settings/ComfortDefaults.test.tsx`)
- follow the admin default until the person chooses; the own choice wins; "use the default" gives it back (`apps/web/src/pages/settings/ComfortDefaults.test.tsx`)
- a System Admin sets the default in Settings with a reason; the card shows who sees what, and a person can reset their own choice (`apps/web/src/pages/settings/ComfortDefaults.test.tsx`)
- a person who is not an admin sees the default read only (`apps/web/src/pages/settings/ComfortDefaults.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1622_comfort_defaults/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/ops/comfort-defaults.controller.ts`
- `apps/api/src/ops/comfort-defaults.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/DisplayExtrasCard.tsx`
- `apps/web/src/components/ScrollMemory.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1622_comfort_defaults.sql`
Tests:
- `apps/api/test/comfort-defaults.test.ts`
- `apps/web/e2e/comfort-defaults.spec.ts`
- `apps/web/e2e/scroll-memory.spec.ts`
- `apps/web/src/components/ScrollMemory.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ComfortDefaults.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-comfort-defaults.md`
- `docs/customer/display-extras.md`
- `docs/reference/relations-map.md`
- `docs/spec/comfort-defaults.md`
