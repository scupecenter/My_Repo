# Plan note for PR #1764: LS-1 item 1: links for acquisition, RF design, readiness handover (re-land of #1054, migration 1771)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1764-ls-1-item-1-links-for-acquisition-rf-des.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1771_site_chain_links.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
