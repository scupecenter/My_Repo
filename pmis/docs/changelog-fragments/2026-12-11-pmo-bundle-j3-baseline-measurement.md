# Bundle J-3 — Baseline and measurement

- Added a baseline writer with a cut-off date: a draft seeded from the latest approved version or from the proposal, item-by-item saving with a milestone-ordering rule, and approval that requires a cut-off date and replaces the previous approved version.
- Actual costs are matched to the baseline by scope, period and currency; earned value is only declared valid when an approved baseline and a match exist, otherwise it shows "unavailable" with the reasons and no misleading zero value.
- A new financial-periods object with matching by date and currency; closing is freezing, not deletion.
- Actual feed from timesheet records: hours and costs by task, with hours without a rate reported instead of being priced at zero.
- A shared scenario identity across funding, capacity simulation and scheduling, with the delivery scenario staying separate.
- Baseline settings in System Values, counters, and rollup that works with any number of projects.
