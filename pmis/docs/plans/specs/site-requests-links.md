# Site Requests register: quick-access to the existing Lists settings (DAY1-47, web only)

Scope: the register of Site Requests (key permits_hse, migrations 0825/0826 already on main) gets the settings gear (`register_permits_hse`) that opens Settings > Registers > Lists, where the SiteRequestKind and PlanItemType catalogues are edited. The Daily Plan page already has its gear (`daily_plan`, Settings > Screens > My Work).

Reuse: `ScreenSettingsLink` and the `SCREEN_SETTINGS` map (one row plus the key picked in `Register.tsx`). No new table, no migration, no API or contract change, no permission change (the gear shows only to people who see Settings).

Already on main from the spec PR (not touched here): the register relabel, request kinds, per-kind levels, assignment-letter draft with scan slot, notifications, Create plan, plan columns, discipline default.

Tests: `registerSiteRequests.test.tsx` (kind dropdown EN/AR, gear target); the central map test checks the new row against Settings tabs and EN/AR names.
