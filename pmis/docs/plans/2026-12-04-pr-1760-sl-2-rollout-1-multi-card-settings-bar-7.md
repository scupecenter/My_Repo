# Plan note for PR #1760: SL-2 rollout 1: multi-card Settings bar + 7 screens move Save into it (stacked on #887)

Written in the verification pass from the diff against `feat/settings-shell`. It adds no scope.

## Steps
1. Review the changed files listed in the spec note `specs/pr-1760-sl-2-rollout-1-multi-card-settings-bar-7.md`.
2. Run the typecheck and the tests listed there in CI.
3. Check connections: migration numbers unique against main and open heads, strings in en and ar, contract changes.
4. Land through the final review only, in stacked order where the base is another branch (`feat/settings-shell`).

## Status
Draft PR. Not merged by this note.
