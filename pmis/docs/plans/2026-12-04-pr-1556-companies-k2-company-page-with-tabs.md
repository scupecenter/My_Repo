# Plan note for PR #1556: Companies K2: company page with tabs

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1556-companies-k2-company-page-with-tabs.md`.

The company-page code itself is already on `main`; this carrier's remaining
delta is the PMO register unification for companies/contractors (Master
decision 397, item 11): migration 12631 and its byte-identical mirror, its
API test, the migration-reservation row, the architecture snapshot counts,
the C4 inventory counts, and the changelog/plan/spec notes.

## Steps
1. Review the changed files listed in the spec note (1 migration + mirror, 1 test file, docs and count files).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. Migration 12631 is additive only (register rules merge and
seeded linkage fields); reverting the code does not unapply it on a database
that already ran it.

## Status
Open PR, not draft. This note does not merge anything.
