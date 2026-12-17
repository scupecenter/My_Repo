# Plan note for PR #1543: S-4: the rate-limit table behind definer doors, data-reset coverage (migration 1460)

Docs only against `main`: the rate-limit store itself (migration 1380, table `rate_limit_events`, five definer doors, KEEP in the data reset plan) is already on main and is described in `docs/spec/rate-limit-store.md`. No migration 1460 exists on main; this carrier adds no migration and no code. Spec note: `specs/pr-1543-s-4-the-rate-limit-table-behind-definer-.md`.

## Steps
1. Review the four documentation files listed in the spec note.
2. Check connections: the data-reset row matches the KEEP decision already on main; the heavy-rate-limits note no longer calls the limiter in-memory.
3. Land on `main`.

## Rollback
Revert the PR. No migration is involved.

## Status
Prepared on current main in wave 7. This note does not merge anything.
