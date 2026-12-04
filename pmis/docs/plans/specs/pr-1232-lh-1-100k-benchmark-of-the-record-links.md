# LH-1: 100k benchmark of the record_links store (R3-16)

Spec note for PR #1232, written in the verification pass from the diff against its base branch (feat/fr2-record-links). It states what the PR contains and adds no scope.

## Covering spec
- `docs/plans/specs/audit-entity-modules.md`

## What the PR changes
- Title: LH-1: 100k benchmark of the record_links store (R3-16)
- Base branch: `feat/fr2-record-links`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/global-setup.ts`
- `apps/api/test/record-links-perf.test.ts`
- `apps/api/test/record-links-seed.sql`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
