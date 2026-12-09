# Dashboard: no plan and no sites (N-004, N-034)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

## Done (verified 2026-12-09)

- N-004: the milestone cards and the On-Air card no longer show the red "-N vs plan" when the milestone has no plan (plan count is zero). The "done of applicable" line stays.
- N-034: with no sites at all the Dashboard says "No sites yet." (EN and AR) instead of the filter message "No site matches these filters."

Both are display rules over fields the API already returns. No data, permission or contract change.

Where: `pages/Dashboard.tsx`, `i18n/en.json` and `ar.json` (`dash.empty_no_sites`), test in `pages/dashboard.test.tsx`.
