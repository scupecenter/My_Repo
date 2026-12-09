# Tree view for Sites (V-2, contract 0.15.944, migration 1674)

Status: built in PR #908. Additive. No new table, no endpoint, no permission change. Plan doc: `docs/plans/2026-11-29-tree-grid.md`.

## Scope

- Reusable `components/TreeGrid.tsx`: ARIA treegrid with levels and expanded state; keyboard Up/Down/Left/Right/Home/End/Enter; RTL chevrons. Open state is held by the screen.
- First screen: Sites, as the `tree` layout through the existing LayoutPanel ViewOption list (`SitesTree.tsx`). Hierarchy: region, site, tasks. Sites come from `GET /sites` with the list's filters; tasks load when a site is opened from `GET /sites/{id}/tasks`, so region scope and row security stay those of the list and the site. Open state is kept on the device (localStorage `pmis.tree.sites`).
- Settings: `ui.features` section `tree_grid` {expand: none|regions, tasks} in Settings > Screens > Interface (EN/AR). Migration 1674 patches `ui_features_seed()` and `ui_features_validate()` in place, as 0850 did.

## Tests

- Web `TreeGrid.test.tsx`, Playwright `e2e/tree-grid.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).

## Excluded

- The tree on other screens (V-5), a server-side saved open state, editing in the tree.

## Connections checked

- Same rows as the Sites list (layout only, no data change); region scope and row security unchanged; Settings section follows the existing ui.features mechanism.

## Rollout

- On where configured; default expand = none. No migration of existing views.
