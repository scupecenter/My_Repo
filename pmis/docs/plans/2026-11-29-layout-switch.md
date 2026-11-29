# Layout switcher as icons (LI-8)

Migration 1042 (db/sql/1042_layout_switch.sql, byte-identical mirror), contract 0.15.1042. Additive. No table, no endpoint, no permission change.

- **Checked first**: `LayoutPanel` is the one component every screen with view modes already uses (V1), so the change lives there and each screen gets it without edits.
- **New**: `components/IconSegmented.tsx` (radio group of icon buttons with tooltips; text items for choices such as Yes / No / All) and `ui.features` section `layout_switch` {style: icons or menu, max_inline: 2 to 6, default 4}. With the icon style the first `max_inline` modes are icons beside the Layout button and the rest are listed under More views in the panel; with `menu` the list stays in the panel as before. Test ids of the modes are unchanged.
- **Display only**: the view value still follows the screen's own mechanism (URL or server draft).
- **Tests**: `LayoutPanel.test.tsx`, `registerLayouts.test.tsx`, Playwright `e2e/layout-switch.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built here**: the Yes / No / All selects (follow-up PR, listed in the PR body).
