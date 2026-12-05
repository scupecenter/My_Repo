# Plan note for PR #1862: Rebuild: LI-2 Select-to-Chooser rollout part 1

Extracted from the diff against `feat/e3-chooser-base-r`. It adds no scope. Spec note: `specs/pr-1862-rebuild-li-2-select-to-chooser-rollout-p.md`.

## Steps
1. Review the changed code listed in the spec note (26 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/e3-chooser-base-r`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
