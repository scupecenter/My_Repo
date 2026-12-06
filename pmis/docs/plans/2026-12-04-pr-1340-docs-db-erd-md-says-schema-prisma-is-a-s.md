# Plan note for PR #1340: docs(db): erd.md says schema.prisma is a subset (142 models), not the source of truth

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1340-docs-db-erd-md-says-schema-prisma-is-a-s.md`.

## Steps
1. Review the changed code listed in the spec note (0 runtime file(s), 0 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
