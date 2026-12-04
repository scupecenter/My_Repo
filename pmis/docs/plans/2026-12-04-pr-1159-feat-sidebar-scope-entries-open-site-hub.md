# Plan note for PR #1159: feat: sidebar scope entries open Site Hub presets, old section routes redirect

Extracted from the diff against `feat/site-hub`. It adds no scope. Spec note: `specs/pr-1159-feat-sidebar-scope-entries-open-site-hub.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/site-hub`).

## Rollback
Revert the PR. The migration 0997_site_hub_defaults.sql, 997_site_hub_defaults.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
