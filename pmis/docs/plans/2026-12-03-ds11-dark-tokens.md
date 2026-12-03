# Plan: info colour, surface levels and panel edges (DS-11)

1. Tokens: `--info`, `--infoBg`, `--infoInk` (7:1 on the fill in light and dark, every design); surface levels `--lvl-0` to `--lvl-3`; `--line-strong` and `--shadow-pop`. `design/tokens.css` synced; Tailwind keys `info*`, `lineStrong`, `shadow-pop`.
2. One class `.pop` on floating panels: Chooser (so Combobox and PeoplePicker), LabelPicker, row actions menu, table menus, unified filter panel, Site Master grid popover, Dashboard share panel, command bar. The cluster banner on the Site page uses the info colour.
3. Tests: the contrast test covers the info pairs in all designs and both themes, levels stepping apart, and a panel edge stronger than a card edge.
4. Stacked on #924 (the Chooser panel uses `.pop`). No API, migration or permission change.
