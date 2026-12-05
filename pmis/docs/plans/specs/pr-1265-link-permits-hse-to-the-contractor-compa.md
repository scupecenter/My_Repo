# Link Permits & HSE to the contractor company (1223)

Spec note for PR #1265, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Link Permits & HSE to the contractor company (1223)
- Base branch: `main`
- Size: 8 files changed, 122 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1223_permits_contractor_link.sql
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
- permits contractor link (migration 1223) (`apps/api/test/register-links.test.ts`)
- declares the Permits & HSE contractor link, not same-site, no check yet, and runs again without error (`apps/api/test/register-links.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1223_permits_contractor_link/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/1223_permits_contractor_link.sql`
Tests:
- `apps/api/test/register-links.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-permits-contractor-link.md`
- `docs/reference/relations-map.md`
