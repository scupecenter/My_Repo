# LS-1 item 8: deliverable to acceptance test link (migration 1772)

Spec note for PR #1766, extracted from the diff against its base branch (`build/g-2-acceptance-tests`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LS-1 item 8: deliverable to acceptance test link (migration 1772)
- Base branch: `build/g-2-acceptance-tests`
- Size: 10 files changed, 119 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1772_deliverables_acceptance_link.sql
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
- deliverable acceptance link (migration 1772) (`apps/api/test/register-links.test.ts`)
- declares the reverse link of 1087, no check yet, and runs again without error (`apps/api/test/register-links.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1772_deliverables_acceptance_link/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/1772_deliverables_acceptance_link.sql`
Tests:
- `apps/api/test/register-links.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-deliverable-acceptance-link.md`
- `docs/reference/relations-map.md`
