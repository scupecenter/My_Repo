# Dashboard: collapsible sections (decision 36, item 5)

Every dashboard card block gets a header bar with a chevron; click to collapse or open. The title is the card's label from the dashboard settings catalogue (EN or AR). "Collapse all" and "Expand all" sit above the blocks. Web only, no migration, no contract change, no new setting.

- The state is remembered per user in this browser (`dash.collapsed.<user id>`). The page opens with each user's last collapsed state.
- A collapsed block is hidden, not unmounted, so its data, filters and links stay as they are.
- Print always shows every block expanded and hides the header bars. A block that renders nothing (a restricted card) shows no header.
- Covered: all blocks on the PMO, CW and TE tabs, EN and AR, RTL (the chevron turns the right way), print, tests (`dashboardCollapse.test.tsx`).
- Connections checked: card order and visibility from Settings, Dashboard Settings catalogue labels, the gear quick access, D55 hub links and the ops cards (they sit inside a block like any other card). No register, template or rights change.
- Excluded: a server-side default per tab ("collapsed by default" in Settings) — it needs a migration and a contract change, so the default is all open and each user's choice is remembered.
- Rollout: nothing beyond the merge itself.
