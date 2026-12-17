# Plan note for PR #1650: feat(ui): tool record header (WH-4)

Extracted from the diff against `feat/wh4-qr-labels`. It adds no scope. Spec note: `specs/pr-1650-feat-ui-tool-record-header-wh-4.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh4-qr-labels`).

## Rollback
Revert the PR. The migration 1519_ui_qr_labels.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
