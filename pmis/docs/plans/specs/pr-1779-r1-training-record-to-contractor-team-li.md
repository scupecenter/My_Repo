# R1: training record to contractor team link (migration 1777)

Spec note for PR #1779, extracted from the diff against its base branch (`build/g-8-training-records`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R1: training record to contractor team link (migration 1777)
- Base branch: `build/g-8-training-records`
- Size: 8 files changed, 81 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1777_training_team_link.sql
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
- training team link (migration 1777) (`apps/api/test/register-links.test.ts`)
- declares the field and the team link, no check yet, and runs again without error (`apps/api/test/register-links.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1777_training_team_link/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/1777_training_team_link.sql`
Tests:
- `apps/api/test/register-links.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-training-team-link.md`
- `docs/reference/relations-map.md`
