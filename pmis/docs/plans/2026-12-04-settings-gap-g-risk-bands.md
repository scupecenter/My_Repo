# SETTINGS-GAP G / SET-GAP-G: System values, group `dash`, risk band limits (2026-12-04)

Stacked on gap F (#2442), E (#2431), D (#2430), C (#2429), B (#2425) and A (#2421).

Built: `RISK_BANDS` of `dashboard-extras.rules.ts` (low 1-4, medium 5-9, high 10-16, critical 20-25; the owner decision of 2026-11-15 asks for a setting for the administrator) becomes `dashboard.risk_band_limits`: three ascending whole numbers 1 to 25, the top score of the low, medium and high bands; critical is every score above the third up to 25. Default [4, 9, 16] reproduces the former bands on every real 5x5 score.

The rules stay pure: `riskBandsFromLimits(limits)` validates the value (three ascending whole numbers in range, else the owner default) and derives the bands; `riskBand` and `buildRiskMatrix` take the bands as an optional argument. The dashboard extras section reads the setting with `calc_setting()` once per section; the register list reads it once per page when it holds risk rows and passes it to `withRiskScore`, so the dashboard and the register agree.

Left out: a per-register override (no owner decision asks for one). Security and rate-limit constants are out of scope.

Migration 2795 replaces `system_values_catalogue()` (nineteen earlier rows plus one). No table, RLS, role, permission key or grant change.

Tests: web card test (the default in the dash card); API pure tests (mirror, catalogue, `riskBandsFromLimits` derivation and fallbacks, the matrix under custom bands). The API suite and tsc run in CI.

Rollback: re-run the 2793 catalogue; revert the service lines. Saved values stay in `settings`.
