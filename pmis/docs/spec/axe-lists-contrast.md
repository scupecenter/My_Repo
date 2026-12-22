# Accessibility fixes found by the screen gate

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

No behavior change; structure and colour only.

1. Home (My Work): the outer `role="list"` held `section` elements, not list items. The outer wrapper is now plain, and each bucket wraps its task rows in its own `role="list"` (the rows are already `listitem`).
2. Site task grid: the `role="grid"` held a generic div and rows without cells. The row container is now `role="rowgroup"`, and the select box, each column cell and the stage row content are `role="gridcell"`. Layout classes are unchanged.
3. Link colour (light theme): `--link` moves from ink-blue-7 to ink-blue-8 so small links (for example "back to sites") reach 4.5:1 on the page background. Dark theme is unchanged. `design/tokens.css` is updated with the source copy.

Checked by the screen gate (axe, en-light 1440): Home and Site Master clean. All three entries are removed from its known-findings list.
