# S-4: the rate-limit table behind definer doors, data-reset coverage (migration 1460)

Spec note for PR #1543, stated against `main`. It adds no scope.

## Covering spec
`docs/spec/rate-limit-store.md` (already on main) covers the store: migration 1380, table `rate_limit_events`, row security on and forced, no table right for the application role, five definer doors (`rl_hit`, `rl_fail_state`, `rl_fail_add`, `rl_reset`, `rl_sweep`), KEEP in the data reset plan. No migration 1460 exists on main.

## Summary
- Title: S-4: the rate-limit table behind definer doors, data-reset coverage (migration 1460)
- Base branch: `main`
- Size: 5 files, documentation only
- Class: No runtime change
- Migration: none in this carrier (1380 is already on main)
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## What this carrier adds
- `docs/ops/data-reset.md`: the `rate_limit_events` KEEP row (transient attempt state, expires by itself).
- `docs/spec/heavy-rate-limits.md`: the closing note says the limiter stores its windows in PostgreSQL (migration 1380) instead of calling it in-memory.
- `HANDOVER.md`: one hardening line for the definer doors of migration 1380 (the original S-4 line is already on main).
- This note and its plan note. The earlier generated notes described a different branch diff (83 files, unrelated migrations and routes) and were replaced.

## Tests added
- none
