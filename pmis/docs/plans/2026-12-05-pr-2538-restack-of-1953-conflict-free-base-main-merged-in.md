# Plan: Restack of #1953: conflict-free (base main merged in)

Status: built and pushed as PR #2538; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1953`; base: `main`.

## Steps as built
1. 889a641782 I1: invoice-receipt match of one invoice, shown in the invoice form (derived, warn mode)
2. d442990ed9 Show the region limit in figures and invoiceMatch themselves (LH-6 strict guard): build the region fragment inline from access.regions, same filter as before
3. 2159cf2831 I1: derived receipt match fields on the Invoices record (migration 3280)
4. 1083e29d0f I1: fix the contract label, 0.15.3280 not 0.15.3290
5. 6f523a312a Add the api test for the invoice match endpoint (I1, 0.15.3280)
6. 6f1a25508f docs: HANDOVER row

## Scope
- API files: 4; web files: 7; database files: 1; test files: 3; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
