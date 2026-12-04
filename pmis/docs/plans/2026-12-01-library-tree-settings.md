# Library side tree, Settings switch (L-Tree batch 1c)

- `api/uiTree.ts`: `UiTree`, `UI_TREE_SEED` (all on), `useUiTree` (the seed fills what the server did not send).
- `pages/settings/TreeSettings.tsx`: the card on Settings > Screens > Interface; a reason, If-Match and an audit row like every interface feature.
- Archive and Media render their `SideTree` only when their switch is on; the map mode of Media never shows one.
- Migration 1371: ui.features section `tree` (archive, media, forms, site_documents; default on). `forms` and `site_documents` take effect with L-Tree batch 2.
- Tests: treeSettings.test.tsx, the switch-off cases of libraryTree.test.tsx and mediaTree.test.tsx, ui-features.test.ts, Playwright library-tree-settings.spec.ts.
