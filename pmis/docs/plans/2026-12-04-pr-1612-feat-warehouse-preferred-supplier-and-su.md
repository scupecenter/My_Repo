# Plan note for PR #1612: feat(warehouse): preferred supplier and supplier list per item (WH-10)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1612-feat-warehouse-preferred-supplier-and-su.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1541_wh_item_suppliers.sql is forward-only; a follow-up migration is needed to undo it.

## Done (verified 2026-12-09)

- Changed code reviewed and landed: PR #1612 merged 2026-12-04; migration 1541_wh_item_suppliers on main.
- Typecheck and the named tests passed in CI before the merge: PR #1612.
- Connections checked, migration number unique, routes and contract paths match, EN and AR keys paired: PR #1612.
- Landed through the final review: PR #1612 merged 2026-12-04.
