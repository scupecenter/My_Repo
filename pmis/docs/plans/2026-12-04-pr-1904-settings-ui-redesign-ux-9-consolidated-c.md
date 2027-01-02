# Plan note for PR #1904: Settings UI redesign (UX-9): consolidated chain, countdown wired, save UX per tab

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1904-settings-ui-redesign-ux-9-consolidated-c.md`.

## Steps
1. Review the changed code listed in the spec note (101 runtime file(s), 19 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021355_confirmation_prefs.sql, 202701021356_settings_defaults.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
