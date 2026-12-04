# Plan note for PR #1726: R3-2 rollout: remaining Intl and toLocaleString sites go through lib/format

Written in the verification pass from the diff against `feat/e2-value-formatter`. It adds no scope.

## Steps
1. Review the changed files listed in the spec note `specs/pr-1726-r3-2-rollout-remaining-intl-and-tolocale.md`.
2. Run the typecheck and the tests listed there in CI.
3. Check connections: migration numbers unique against main and open heads, strings in en and ar, contract changes.
4. Land through the final review only, in stacked order where the base is another branch (`feat/e2-value-formatter`).

## Status
Draft PR. Not merged by this note.
