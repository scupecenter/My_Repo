# Plan note for PR #1993: E4 follow-up: paste uses the import wizard cleaning rules (shared module)

Extracted from the diff against `di/feat/fr16-import-wizard`. It adds no scope. Spec note: `specs/pr-1993-e4-follow-up-paste-uses-the-import-wizar.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`di/feat/fr16-import-wizard`).

## Rollback
Revert the PR. The migration 3810_paste_cap_display.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
