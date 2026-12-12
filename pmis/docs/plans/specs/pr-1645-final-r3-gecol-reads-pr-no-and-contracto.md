# FINAL-R3: GECOL reads pr_no and contractor from the linked order (1090) - supersedes #1207

Spec note for PR #1645, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-R3: GECOL reads pr_no and contractor from the linked order (1090) - supersedes #1207
- Base branch: `main`
- Size: 11 files changed, 141 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1090_gecol_read_from_order.sql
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
- refuses the approval without a party, and with a party that has no contract for GECOL; accepts with one chosen by id; a typed GECOL contractor is refused (derived, 1090) (`apps/api/test/contracts-parties.test.ts`)
- gecol reads pr_no and contractor from the order (migration 1090) (`apps/api/test/gecol-read-order.test.ts`)
- points the two gecol derive rules at the linked order with the same-site fallback kept (`apps/api/test/gecol-read-order.test.ts`)
- marks the typed gecol contractor derived (read-only, never typed twice) and leaves the required pr_no typed (`apps/api/test/gecol-read-order.test.ts`)
- applies a self-approval through the same rules: the uploader who also holds L2 needs a step-up and is flagged (`apps/api/test/templates-import.test.ts`)
- a GECOL file row is not approved by the file alone: the approval needs the party, chosen by id (the contractor column is derived, 1090) (`apps/api/test/templates-import.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1090_gecol_read_from_order/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/1090_gecol_read_from_order.sql`
Tests:
- `apps/api/test/contracts-parties.test.ts`
- `apps/api/test/gecol-read-order.test.ts`
- `apps/api/test/master-export.test.ts`
- `apps/api/test/templates-import.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-final-r3-gecol-contractor.md`
- `docs/reference/relations-map.md`
