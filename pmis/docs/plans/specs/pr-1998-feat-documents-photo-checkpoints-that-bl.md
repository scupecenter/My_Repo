# feat(documents): photo checkpoints that block a submit, off by default (N-100, 0847)

Spec note for PR #1998, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(documents): photo checkpoints that block a submit, off by default (N-100, 0847)
- Base branch: `main`
- Size: 9 files changed, 162 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 847_photo_checkpoint_blocking.sql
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
- N-100 photo checkpoint blocking migration (`apps/api/test/photo-checkpoint-blocking.test.ts`)
- patches an anchor that exists in the live definitions (`apps/api/test/photo-checkpoint-blocking.test.ts`)
- is idempotent, additive and mirrored byte for byte (`apps/api/test/photo-checkpoint-blocking.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0847_photo_checkpoint_blocking/migration.sql`
- `contracts/openapi.yaml`
- `db/sql/847_photo_checkpoint_blocking.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/photo-checkpoint-blocking.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-photo-checkpoint-blocking.md`
- `docs/ops/data-quality.md`
