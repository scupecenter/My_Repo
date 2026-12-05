# Plan note for PR #1492: XL-6 e3: built-in registers take computed columns through Settings (coverage + audit finding)

Extracted from the diff against `feat/calc-columns-e1`. It adds no scope. Spec note: `specs/pr-1492-xl-6-e3-built-in-registers-take-computed.md`.

## Steps
1. Review the changed code listed in the spec note (1 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/calc-columns-e1`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
