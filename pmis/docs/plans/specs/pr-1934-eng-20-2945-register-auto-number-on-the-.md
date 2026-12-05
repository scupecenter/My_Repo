# ENG-20 (2945): register auto_number on the unified numbering core

Spec note for PR #1934, extracted from the diff against its base branch (`feat/eng20-unified-numbering`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-20 (2945): register auto_number on the unified numbering core
- Base branch: `feat/eng20-unified-numbering`
- Size: 7 files changed, 133 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 2945_register_autonum_unified.sql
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
- reg_autonum_next over numbering_core (`apps/api/test/register-autonum-unified.test.ts`)
- matches the 0955 body on an empty column, with gaps, truncation and non-numeric neighbours (`apps/api/test/register-autonum-unified.test.ts`)
- keeps the legacy body and the new body owned by the definer and closed to the public (`apps/api/test/register-autonum-unified.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2945_register_autonum_unified/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/2945_register_autonum_unified.sql`
Tests:
- `apps/api/test/register-autonum-unified.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-register-autonum-unified.md`
