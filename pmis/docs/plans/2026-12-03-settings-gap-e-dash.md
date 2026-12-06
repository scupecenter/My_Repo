# SETTINGS-GAP E: System values, group `dash` (2026-12-03)

Stacked on gap D (#2430), C (#2429), B (#2425) and A (#2421). Second audit pass: numbers in API code with no Settings control (non-security).

Built: `STALE_DAYS` (30) and `DUE_SOON_DAYS` (7) of `dashboard-ops.rules.ts` become the settings `dashboard.ops_stale_days` (1 to 365) and `dashboard.ops_due_soon_days` (1 to 90). The pure rules take the value as a parameter with the old constant as default. `dashboard-ops.service.ts` reads each setting with `calc_setting()` and falls back to the old number when the value is missing, not a whole number or out of range.

Found, not built (need a decision on ranges or touch more files): `SCURVE_WEEKS` 26 and `TOP_RISKS` 10 (weekly pack), `DEFAULT_WEEKS` 12 and `MAX_WEEKS` 26 (progress curve), env `DASHBOARD_CACHE_TTL_MS`. Security and rate-limit constants are out of scope.

Migration 2792 replaces `system_values_catalogue()` (thirteen earlier rows plus two). No table, RLS, role, permission key or grant change.

Tests: web card test; API rules test (windows as parameters, defaults) and a pure migration test. The API suite and tsc run in CI (not runnable locally).

Rollback: re-run the 2789 catalogue; revert the two service lines. Saved values stay in `settings`.
