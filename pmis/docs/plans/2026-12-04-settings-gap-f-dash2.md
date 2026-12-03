# SETTINGS-GAP F: System values, group `dash`, curve and weekly pack (2026-12-04)

Stacked on gap E (#2431), D (#2430), C (#2429), B (#2425) and A (#2421).

Built: `DEFAULT_WEEKS` 12 and `MAX_WEEKS` 26 of `progress-curve.service.ts`, `SCURVE_WEEKS` 26 and `TOP_RISKS` 10 of `weekly-pack.service.ts` become `dashboard.curve_default_weeks`, `dashboard.curve_max_weeks`, `exports.weekly_pack_scurve_weeks` and `exports.weekly_pack_top_risks`. Each service reads its settings with `calc_setting()` and keeps the old constant as the fallback when a value is missing, not a whole number or out of range. The default weeks are capped at the maximum.

Left out: env `DASHBOARD_CACHE_TTL_MS` (deployment setting, not an admin one). Security and rate-limit constants are out of scope.

Migration 2793 replaces `system_values_catalogue()` (fifteen earlier rows plus four). No table, RLS, role, permission key or grant change.

Tests: web card test (defaults); API pure tests (mirror, catalogue, services read the keys). The API suite and tsc run in CI.

Rollback: re-run the 2792 catalogue; revert the service lines. Saved values stay in `settings`.
