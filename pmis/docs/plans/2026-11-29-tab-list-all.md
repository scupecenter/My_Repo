# One tab strip everywhere (FINAL-U4b)

- Stacked on the TabList rollout (MO-3): the underline strips already use `TabList`.
- `TabList` gets `pill` (no sliding underline) and arrow-key movement (Left, Right, Home, End; mirrored when the strip is right-to-left; disabled tabs skipped) read from `useTabListSettings`.
- `NavTab` is a NavLink with role tab and aria-selected following the route, for Library and Settings.
- Converted: Library tabs, Settings top and section strips, bell panel (docked and floating), saved views, People sub-tabs, studio add dialog.
- Migration 1058: ui.features section `tab_list` {`arrow_keys`}, default false. Settings > Screens > Interface, card Tab strips.
- Tests: tabListKeys.test.tsx, ui-features.test.ts, Playwright tab-list.spec.ts.
