# Plan note for PR #1988: feat(warehouse): installed quantity of a site item follows the As-Built record

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1988-feat-warehouse-installed-quantity-of-a-s.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3900_wh_site_installed_qty.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

#1988 merged; mirror db/sql/3900_wh_site_installed_qty.sql on main
