# Dashboard views per role (FINAL-D5)

Status: built (draft PR), off by default.

Ahmed's request: Management sees the full dashboard, the PM role the PMO part, the Civil Work Team Lead the Civil Work part, the TE Team Lead the TE part. Each role's view is set in Settings (full or partial per role) so the admin can widen any role. Layout only.

## Setting
`ui.features.dash_role_views`: `{ enabled: false, roles: { CODE: { tabs: [pmo|cw|te...], hidden: { pmo: [cardCode], cw: [], te: [] } } } }`. Seeded entries: MANAGEMENT = pmo, cw, te. PM = pmo. CW_TL = cw. TE_TL = te. Migration 1291 (additive, patches `ui_features_seed()` and `ui_features_validate`), audited writes with a reason and If-Match like the other interface features.

## Rules
- Off (the default): nothing changes.
- Tabs: the tabs shown are the union over the roles the user holds now. A role with no entry shows all tabs. The result is intersected with `effective.dashboard_tabs`, so it can only narrow, never widen. If the result would be empty the allowed tabs stay.
- Cards: a card of a tab is hidden only when every role held hides it. The user's own saved layout of that tab wins over the role's hidden cards.
- A tab outside the view cannot be reached by the URL either (the existing clamp).
- System Admin: no entry, so unaffected.

## Not changed
Data access, permissions, scopes, the dashboard API and every other screen. The role's own tab grants (Settings > Roles) stay the limit.

## Where
`api/dashRoleViews.ts` (pure helpers and hook), `pages/Dashboard.tsx`, `pages/settings/DashRoleViewsSettings.tsx`, migration `1291_dash_role_views` and `db/sql/1291_dash_role_views.sql`. Tests: `api/dashRoleViews.test.ts`, `apps/api/test/ui-features.test.ts`.
