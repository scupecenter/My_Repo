# SET-DEEP-12A remainder: failed-jobs lookback and sessions listing limits (migration 1636)

Settings deep review item 12A remainder. Two numbers of the operational-limits family sat in the code; they now live in the guarded setting `ops.limits` (0402), edited in Settings > Security > Limits.

## What changes

1. **`jobs.alert_lookback_hours`** (new key, group `system`, unit hours, default 24, min 1, max 168). The admin alerts strip (`dashboard-alerts-strip.service.ts`) looked back a hardcoded `interval '24 hours'` for failed job runs; it now reads the limit through the 30-second ops-limits cache (`limit('jobs.alert_lookback_hours')`). The default is the number the code used before, so nothing changes until an admin changes the value.
2. **Online-now sessions listing alignment.** `logs.service.ts` filtered sessions with a hardcoded `interval '8 hours'`, the same concept and the same number as the session idle setting that `session.service.ts` already reads through `ops_limit('session.idle_hours')` (default 8). The listing now reads `limit('session.idle_hours')` too: one setting governs the one concept (decRC-1: one source for one meaning). No new key; `session.idle_hours` exists since 0402.

## How

- Migration `1251_alert_lookback_hours` patches `ops_limits_catalogue()` in place, anchored on the first key of the list, idempotent (pattern of 0563, 0571, 0531). Mirror `db/sql/1251_alert_lookback_hours.sql` is byte-identical.
- Both services read through `limit()` in `src/ops/ops-limits.ts`; a change applies within 30 seconds.
- UI: group `system` joins the Limits page groups; EN/AR labels and hints added. Mock catalogue gains the key.
- Contract 0.15.1636: `OpsLimitItem.key` gains `jobs.alert_lookback_hours`, `OpsLimitItem.group` gains `system`. Additive; no operation changes.

## Out of scope

- The export link life in `files.limits` (the rest of item 12A) is the Settings agent's carrier PR #2029; disjoint from this change.
- The remaining hardcoded windows that are computational, not policy (capacity.service 7d window), stay in the code.
