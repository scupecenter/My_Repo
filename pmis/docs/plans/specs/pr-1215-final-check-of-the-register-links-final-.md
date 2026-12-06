# Final check of the register links (FINAL-CHECK)

Spec note for PR #1215, extracted from the diff against its base branch (`feat/lh12-link-health-page`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Final check of the register links (FINAL-CHECK)
- Base branch: `feat/lh12-link-health-page`
- Size: 49 files changed, 4704 insertions(+), 2074 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 855_link_health.sql, 1625_link_suggest.sql, 857_link_derive.sql, 1626_save_warnings.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/registers/link-derive.controller.ts`)
- PUT / (`apps/api/src/registers/link-derive.controller.ts`)
- GET /links/health (`apps/api/src/registers/p4c.controller.ts`)
- GET /:key/link-derive/:field (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/links/health
- /registers/{key}/link-suggest/{field}
- /registers/{key}/save-warnings
- /settings/register-link-derive
- /registers/{key}/link-derive/{field}

## Schema models added
- none

## Settings keys referenced
- links.final_title
- links.final_hint
- links.final_script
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
- links.health_title
- links.health_links
- links.health_orphans
- links.health_empty
- links.health_export
- links.health_hint
- links.health_search
- links.health_show
- links.health_rows
- links.health_ok
- links.enforce
- links.health_fix
- links.health_add
- links.health_none

## Strings added (key names)
- en (931): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title
- ar (946): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title

## Tests added
- final-check SQL (`apps/api/test/final-check-sql.test.ts`)
- every query runs and returns the columns the report reads (`apps/api/test/final-check-sql.test.ts`)
- runs in a read only session: a write is refused (`apps/api/test/final-check-sql.test.ts`)
- auto-fill rules of the links (migration 0857) (`apps/api/test/register-links.test.ts`)
- saves a rule with a reason, refuses a bad one, and returns the values of the picked record (`apps/api/test/register-links.test.ts`)
- link suggestions (migration 1625) (`apps/api/test/register-links.test.ts`)
- ranks the exact number first, then the same site, and returns at most three (`apps/api/test/register-links.test.ts`)
- link health (migration 0855) (`apps/api/test/register-links.test.ts`)
- counts broken and empty links per declared link with example records, for a System Admin only (`apps/api/test/register-links.test.ts`)
- save warnings (migration 1626, L7) (`apps/api/test/register-links.test.ts`)
- warns about an expired permit of the site for an order, stays quiet for other registers, and writes nothing (`apps/api/test/register-links.test.ts`)
- final-check report (`apps/web/src/finalCheckScript.test.ts`)
- marks broken records and an enforced link with broken records as FAIL (`apps/web/src/finalCheckScript.test.ts`)
- is all OK on clean data (`apps/web/src/finalCheckScript.test.ts`)
- FinalCheckPanel (`apps/web/src/pages/settings/FinalCheckPanel.test.tsx`)
- counts broken links and the links that can be switched on (`apps/web/src/pages/settings/FinalCheckPanel.test.tsx`)
- LinkDerivePanel (L1) (`apps/web/src/pages/settings/LinkDerivePanel.test.tsx`)
- lists the rules and switches one off with a reason, removing nothing (`apps/web/src/pages/settings/LinkDerivePanel.test.tsx`)
- says so when no rule exists yet (`apps/web/src/pages/settings/LinkDerivePanel.test.tsx`)
- LinkHealthPanel (L3) (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows the broken and the empty counts per link and a one-click open for each broken record (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows nothing when the caller may not read the report (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- LinkHealthPanel page (LH-12) (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- totals, lists the worst link first, filters and searches, and offers the empty records too (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0855_link_health/migration.sql`
- `apps/api/prisma/migrations/1625_link_suggest/migration.sql`
- `apps/api/prisma/migrations/0857_link_derive/migration.sql`
- `apps/api/prisma/migrations/1626_save_warnings/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/registers/link-derive.controller.ts`
- `apps/api/src/registers/link-derive.schema.ts`
- `apps/api/src/registers/link-derive.service.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/registerLinks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.p4c.ts`
- `apps/web/src/mocks/handlers.registerLinks.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/FinalCheckPanel.tsx`
- `apps/web/src/pages/settings/LinkDerivePanel.tsx`
- `apps/web/src/pages/settings/LinkHealthPanel.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/855_link_health.sql`
- `db/sql/1625_link_suggest.sql`
- `db/sql/857_link_derive.sql`
- `db/sql/1626_save_warnings.sql`
- `tools/final-check.mjs`
Tests:
- `apps/api/test/final-check-sql.test.ts`
- `apps/api/test/register-links.test.ts`
- `apps/web/src/finalCheckScript.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/FinalCheckPanel.test.tsx`
- `apps/web/src/pages/settings/LinkDerivePanel.test.tsx`
- `apps/web/src/pages/settings/LinkHealthPanel.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-final-check.md`
- `docs/changelog-fragments/2026-11-30-link-health-page.md`
- `docs/ops/final-check.md`
- `docs/ops/link-health-page.md`
- `docs/reference/relations-map.md`
- `docs/specs/l1-link-derive.md`
- `docs/specs/l2-link-suggest.md`
- `docs/specs/l3-link-health.md`
- `docs/specs/l7-save-warnings.md`
