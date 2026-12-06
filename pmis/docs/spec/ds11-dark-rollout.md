# DS-11 rollout: floating panels use the dark-mode aware edge and shadow

Stacked on the DS-11 token PR (#1000). Every floating panel (popover, menu, drawer, notification panel, reset result dialog, selection bar) takes its edge and shadow from the tokens: `.pop` (stronger edge, deeper shadow in dark) or `shadow-pop` where the panel keeps its own border colour.

- Moved: 9 popovers and menus that used a raw `shadow-lg` (studio menus, table standard pane, export menu, sidebar menu, page header menu, people admin menu, field history, layout panel, row actions), the notification panel (floating and docked), the drawer frame, the reset result dialog, the table selection bar.
- Kept: the post-login logo tile (decorative, not a panel); the form preview frame is white on purpose (it previews a printed document).
- Guard: `lib/popPanels.test.ts` fails on any raw `shadow-lg` or `shadow-xl` in components and pages.
- Assumptions: no DS-11 rollout list exists in a PR body ("builder list not yet in a PR body"); this list is the result of a scan of z-index floating panels and raw shadows on the #1000 head. Hard-coded `#fff`/`#000` in chart and print code were not changed (they are outside the screens' theme).
- No API, migration, permission or security change.
