# Plan note for PR #1461: C-02 phase 3: remove unused web exports (scan + tsc + lint)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1461-c-02-phase-3-remove-unused-web-exports-s.md`.

## Steps
1. Review the record listed in the spec note (docs only on current main: 24 of the 26 removals are already on main, 2 components are kept on main with fill-on-pick wiring).
2. No code change remains, so no typecheck or test is owed by this carrier; CI still runs on the exact head.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Open PR. This note does not merge anything.
