# D31: the two far-end data quality checks

Decision D31 (GSDN_Rebuild_Decisions.md): fibre sites (Core, MFN, FN) have no uplink or far-end (a far-end written N/A gives uplink N/A, no On-Air rule); only HUB and Terminal have a far-end. Two data quality flags: (1) HUB or Terminal without a MW Far-end Site, or N/A; (2) Core, MFN or FN with a MW Far-end Site written. The audit found neither flag in the Data quality report.

## What changes
- Report (`GET /reports/data-quality`): two new checks, `hub_terminal_missing_far_end` and `fibre_site_with_far_end`, built by `farEndCheckSql()` in `data-quality.service.ts`. The far-end is the `mw_far_end_site` of the site's current, non-voided RF & Design record; a site with no such record has none. Rows carry site, region, site type and the problem name, never the value. Regions of the caller apply as in every other check.
- Setting `data_quality.report`: migration 5132 widens the closed list and the default list in `data_quality_normalize()`, patched in place (anchored, idempotent, same owner and rights). A saved setting keeps the admin's choice; the two new checks are switched on in Settings > Data > Quality.
- Contract (openapi enum x3), web (`DQ_CHECKS`, labels and help, en and ar), docs/ops/data-quality.md, CHANGELOG.

## Not changed
No table, column, grant, role, permission, trigger or RLS. N/A stays the allowed way to say a fibre site has no far-end. The uplink derivation and LOS Result of D30 are separate work.

## Tests
`data-quality.test.ts`: the default list and a save with the new checks; the two queries over HUB/Terminal/Core/MFN/FN sites with blank, N/A, written and missing far-ends return exactly the flagged sites.
