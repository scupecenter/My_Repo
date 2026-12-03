# Data hub review and the templates page views (DAY1-38)

Status: built. Web only, no migration, no endpoint change (contract history 0.15.4232).

## The ask (master-list row DAY1-38)
Review the data-entry menu (name, look, contents, page order); the templates page with cards as the default
view and a cards/table/compact switcher; a quick-download bar above with two dropdowns (the template, then the
action: blank, pre-filled, upload). Related and already landed: the menu named "Data hub", the Data hub
settings in one place under a Data hub tab with a gear on the hub, the gear-on-every-screen rule.

## The menu review (what exists, kept)
- Name and landing: the data group of the menu opens on **Data hub** (`navItems.ts`: `data_hub` first, then
  Templates, Master import, Column mapping). The order is kept: hub first as the landing, then the working
  pages in the order a person needs them (get a file, send a file, map columns).
- Look and contents: the Data hub landing page has the quick download bar and five widgets (batches that need
  an action, template changes, recent uploads and exports, data health, the admin section), each hideable in
  Settings > Screens > Data hub; the Data hub settings sit in one place with the gear on the hub
  (`PageHeader settings="data_hub"`), the same gear pattern every screen carries. No analytic charts on the
  hub (they belong to the Dashboard).
- Conclusion of the review: name, look, contents and page order match the ask as already built; this PR
  changes nothing in the menu.

## What was built (the real gap)
The Templates page was table-only.
- **Cards are the default view** of the template catalogue: one card per template (name, kind chip, id,
  version, issue date, the same actions as the table row), grouped as before (the Master and the special
  files, the stream sections, the registers).
- **A cards/table/compact switcher** above the catalogue. The table is the view the page had; compact is a
  dense one-line list for many templates at a glance. The choice rides in the URL (`?view=table`,
  `?view=compact`; cards is the bare URL), like the other filters of the page, so a view can be shared or
  bookmarked. The per-template test ids are the same in every view, so no existing behaviour or test breaks.
- **The quick download bar above the catalogue**: the existing `TemplateQuickBar` of the Data hub (two
  cascading dropdowns: the template, then the action that template allows: blank, pre-filled, upload). It
  calls the same download and upload paths as the row buttons, so the audit and "your last downloads" are
  unchanged.
- EN/AR parity: four new keys (`tpl.view_label`, `tpl.view_cards`, `tpl.view_table`, `tpl.view_compact`); the
  bar reuses the existing `dhub` strings.

## Tests
`templates.test.tsx` (2 new): cards are the default with the bar above and every row action present, the
switcher moves through table and compact keeping the rows, and the view rides in the URL. The i18n suites
(arOrphans, arPlurals, missingKeys) re-run green. This box cannot run the repo-wide typecheck (out of heap);
CI is the first full run, as with the previous web PRs.

## Rollout
No migration, no endpoint or permission change. The default view changes from table to cards; anyone can
switch back, and a link with `?view=table` opens the old view directly. Contract label `0.15.4232` (no
migration).
