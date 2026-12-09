# Plan note for PR #1357: fix(security): rate limiter counters stored in the database (migration 1380)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1357-fix-security-rate-limiter-counters-store.md`.

## Steps
1. Review the changed code listed in the spec note (23 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1380_rate_limit_store.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Done (verified 2026-12-09)

- Changed code reviewed and landed: PR #1357 merged 2026-12-05; migration 1380_rate_limit_store on main.
- Typecheck and the named tests passed in CI before the merge: PR #1357.
- Connections checked, migration number unique, docs in the same PR: PR #1357.
- Landed through the final review: PR #1357 merged 2026-12-05.
