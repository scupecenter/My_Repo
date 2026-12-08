# LS-1 item 1: links for acquisition, RF design, readiness handover (re-land of #1054, migration 1771)

Spec note for PR #1764, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LS-1 item 1: links for acquisition, RF design, readiness handover (re-land of #1054, migration 1771)
- Base branch: `main`
- Size: 10 files changed, 170 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1771_site_chain_links.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- site chain links (migration 1771) (`apps/api/test/register-links.test.ts`)
- declares the five links, same site, no check yet, and runs again without error (`apps/api/test/register-links.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1771_site_chain_links/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/1771_site_chain_links.sql`
Tests:
- `apps/api/test/register-links.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-ls1-item1-links.md`
- `docs/reference/relations-map.md`
