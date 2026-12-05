# Default view by role (V-6)

Migration 1040 (db/sql/1040_role_default_views.sql, byte-identical mirror), contract 0.15.1040. Additive. No table, no endpoint, no permission change.

- **Checked first**: a default saved view per person per screen exists (0.15.582) and views can be shared to users, groups, roles and regions within the sharer's own rights (`can_share`). Neither is changed.
- **New**: `ui.features` section `role_views` {items: [{role_id, screen_key, view_id}]} (up to 100, default none) in Settings > Screens > Interface. `lib/roleViews.ts` picks the first entry whose role the person holds now and whose view is in the list the person can already see; `SavedViews` uses it only when the person has no default of their own, once, as the personal default already does.
- **Display only**: nothing is shared, no right is read or widened; a view the person cannot see is ignored.
- **Tests**: `lib/roleViews.test.ts`, `defaultView.test.tsx`, Playwright `e2e/role-views.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built**: a view shared automatically to the role, a default for screens without saved views.
