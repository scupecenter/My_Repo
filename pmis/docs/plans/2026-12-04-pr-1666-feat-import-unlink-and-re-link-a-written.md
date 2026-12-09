# Plan note for PR #1666: feat(import): unlink and re-link a written name (DI-9, re-land)

Status (checked against main 2026-12-09): 1 of 4 points executed, 3 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Unlink a written name (DI-9): no unlink code path found in api or web
- Re-link a written name: not found
- EN and AR keys paired: not found


Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1666-feat-import-unlink-and-re-link-a-written.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

- Docs: changelog fragment: docs/changelog-fragments/2026-11-29-di9-unlink.md
