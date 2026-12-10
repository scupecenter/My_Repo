# LS-1 items 1-4: link health, suggested links, auto-fill, save warnings (re-land of #778, migrations 1773 and 1776)

Spec note for PR #1772, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LS-1 items 1-4: link health, suggested links, auto-fill, save warnings (re-land of #778, migrations 1773 and 1776)
- Base branch: `main`
- Size: 27 files changed, 645 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1773_link_health.sql, 1776_save_warnings.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /links/health (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/links/health

## Schema models added
- none

## Settings keys referenced
- links.health_title
- links.health_hint
- links.health_rows
- links.health_orphans
- links.health_ok
- links.health_empty
- links.health_fix

## Strings added (key names)
- en (8): health_title, health_hint, health_orphans, health_empty, health_ok, health_fix, health_failed, health_rows
- ar (8): health_title, health_hint, health_orphans, health_empty, health_ok, health_fix, health_failed, health_rows

## Tests added
- link suggestions (migration 1774) (`apps/api/test/register-links.test.ts`)
- ranks the exact number first, then the same site, and returns at most three (`apps/api/test/register-links.test.ts`)
- link health (migration 1773) (`apps/api/test/register-links.test.ts`)
- counts broken and empty links per declared link with example records, for a System Admin only (`apps/api/test/register-links.test.ts`)
- save warnings (migration 1776, L7) (`apps/api/test/register-links.test.ts`)
- warns about an expired permit of the site for an order, stays quiet for other registers, and writes nothing (`apps/api/test/register-links.test.ts`)
- LinkHealthPanel (L3) (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows the broken and the empty counts per link and a one-click open for each broken record (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows nothing when the caller may not read the report (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1773_link_health/migration.sql`
- `apps/api/prisma/migrations/1776_save_warnings/migration.sql`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.p4c.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/LinkHealthPanel.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/1773_link_health.sql`
- `db/sql/1776_save_warnings.sql`
Tests:
- `apps/api/test/register-links.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/LinkHealthPanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-ls1-items1-4.md`
- `docs/reference/relations-map.md`
- `docs/specs/l2-link-suggest.md`
- `docs/specs/l3-link-health.md`
- `docs/specs/l7-save-warnings.md`
