# Plan note for PR #1185: LI-7: row hover quick actions and key C for a new row

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1185-li-7-row-hover-quick-actions-and-key-c-f.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1068_row_quick.sql is forward-only; a follow-up migration is needed to undo it.

## Done (verified 2026-12-09)

- Changed code reviewed and landed: PR #1185 merged 2026-12-04; migration 1068_row_quick on main.
- Typecheck and the named tests passed in CI before the merge: PR #1185.
- Connections checked, migration number unique, EN and AR keys paired, docs in the same PR: PR #1185.
- Landed through the final review: PR #1185 merged 2026-12-04.
