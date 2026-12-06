# Plan note for PR #1790: feat(bi): changed-since watermark and no-table deletions story (m208 f)

Extracted from the diff against `feat/pkgA-m208-bi-odata`. It adds no scope. Spec note: `specs/pr-1790-feat-bi-changed-since-watermark-and-no-t.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/pkgA-m208-bi-odata`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
