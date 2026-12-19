# Plan note for PR #1146: DI-14 step 2: undo an import batch through the existing flows

Extracted from the diff against `feat/di14-undo-plan`. It adds no scope. Spec note: `specs/pr-1146-di-14-step-2-undo-an-import-batch-throug.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/di14-undo-plan`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
