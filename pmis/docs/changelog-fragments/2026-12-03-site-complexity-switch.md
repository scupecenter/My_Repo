## 2026-12-03 (DAY1-16): Site-complexity weighting switch in Settings
**Added**
- Settings > Dashboard gains the site-complexity weighting switch (the `dashboard.site_complexity_weighting` setting): turning it off pins every derived complexity factor at 1, so aggregate-number calculation returns exactly to what it was before it, and turning it on restores the weighting. The switch is enabled by default, the change has a reason and its own audit record, and it applies from the next dashboard read without rewriting saved snapshots. No new table or permission.
