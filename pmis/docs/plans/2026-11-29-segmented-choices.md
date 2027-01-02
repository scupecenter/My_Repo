# Segmented choices (LI-8 follow-up)

No migration, no contract change, no permission change. Stacked on `feat/layout-switch` (it adds `IconSegmented`).

- **Places moved to `IconSegmented` (7 of 7)**: FilterBuilder boolean value; SiteAdminEdit custom Yes/No/none; SitesBulkEdit boolean value; SlaRuleAdmin pause filter and bulk pause; StudioLists status filter; DailyPlanSettings scope.
- **Kept as dropdowns**: lists with more than three choices or long labels (role, region, status of users, and so on): a row of buttons would not fit.
- **Test ids**: the group keeps the old id; each button is `<id>-<value>` (`-none` for the empty value).
- **Tests**: dailyPlan.test.tsx updated; 17 related test files pass.
