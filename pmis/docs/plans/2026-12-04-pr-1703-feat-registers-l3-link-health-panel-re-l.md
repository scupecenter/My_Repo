# Plan note for PR #1703: feat(registers): L3 link health panel (re-land, migration 1654)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1703-feat-registers-l3-link-health-panel-re-l.md`.

## Steps
1. Review the changed code listed in the spec note (28 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1113_report_company_contacts.sql, 1114_report_contact_attachments.sql, 1654_link_health.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
