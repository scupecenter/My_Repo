# Plan note for PR #1574: WH-3: global Scan everywhere on the shared scanTarget helper (migration 1485, contract 0.15.1485)

Extracted from the diff against `feat/scan-target`. It adds no scope. Spec note: `specs/pr-1574-wh-3-global-scan-everywhere-on-the-share.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/scan-target`).

## Rollback
Revert the PR. The migration 1485_global_scan.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
