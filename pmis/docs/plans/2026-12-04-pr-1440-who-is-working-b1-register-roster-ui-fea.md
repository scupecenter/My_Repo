# Plan note for PR #1440: Who is working b1: register roster + ui.features presence (migration 1372)

Extracted from the diff against `feat/who-working-spec`. It adds no scope. Spec note: `specs/pr-1440-who-is-working-b1-register-roster-ui-fea.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/who-working-spec`).

## Rollback
Revert the PR. The migration 1372_who_working.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
