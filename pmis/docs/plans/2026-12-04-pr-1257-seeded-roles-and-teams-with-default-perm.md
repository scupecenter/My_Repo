# Plan note for PR #1257: Seeded roles and teams with default permission presets (level 1 / level 2 / admin)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1257-seeded-roles-and-teams-with-default-perm.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1221_seed_role_presets.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
