# Plan note for PR #1760: SL-2 rollout 1: multi-card Settings bar + 7 screens move Save into it (stacked on #887)

Extracted from the diff against `feat/settings-shell`. It adds no scope. Spec note: `specs/pr-1760-sl-2-rollout-1-multi-card-settings-bar-7.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/settings-shell`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
