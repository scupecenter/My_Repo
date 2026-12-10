# Plan note for PR #1714: S4 re-land: Automation and links health page (of #1060, migration 1762)

Extracted from the diff against `feat/l3-link-health`. It adds no scope. Spec note: `specs/pr-1714-s4-re-land-automation-and-links-health-p.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/l3-link-health`).
5. Lands after #1060: `link_derive_json` (migration 0857, with the door-gate) is built in #1060, so #1060 merges before this PR.

## Rollback
Revert the PR. The migration 1762_automation_links_health.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
