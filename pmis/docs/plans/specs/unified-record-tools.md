# FINAL-U3: one shared Export / History / Documents / Linked-records panel (batch 1)

Front end only: no migration, no contract change, no grant or permission change.

## The shared set — `apps/web/src/components/RecordTools.tsx`

- `ExportMenu`: the one Export button and options. Given the applicable options of the page (current-view export through the exports service, visible-rows CSV, site pack), a single option renders that option's button exactly as before (same test id, same DOM); two or more open one menu under one Export button. The options are the existing `ExportViewButton`, `ExportCsvButton` and `SitePackButton`, which now take an optional `className` (and the CSV button an optional `label`) so they sit in a menu unchanged in behavior.
- `HistoryPanel`: the one History panel (the existing `HistoryDialog`): who changed which field from what to what, newest first, Restore through the normal writer.
- `DocumentsPanel`: the one Documents panel, keyed by target — a register record (its own slots, plus the slots of the task it is the source of) or a site (its slots by stage). Same upload, versions, withdraw, download and audit everywhere.
- `LinkedRecordsPanel`: the one Linked-records panel, keyed by target — today the site target (the registers with records at the site and the records they point to through the declared links, read only).

Nothing here is a parallel implementation: each piece delegates to the existing exports service, audit history, document slots and site-linked read.

## Batch 2 wiring

- The one "export current view" run is extracted as `useViewExport` (in `ExportDialog.tsx`); the view button, the `ExportMenu` and the template menu's export item all run through it.
- `ExportMenu` takes `extra` items, so a page-specific export (the security-log download) renders through the one menu as well.
- Approvals and My Work: the visible-rows CSV export renders through `ExportMenu` (single option: unchanged DOM and test ids).
- Security log: the export button renders through `ExportMenu` (one extra item, same test id).
- Remaining for a later batch: the Dashboard Share/Export menu (its formats and share links are a larger fold) and the two menu shells themselves (`ExportMenu` and the template menu share the items; their shells merge later).

## Batch 3 wiring

- Site snags: the visible-rows CSV renders through `ExportMenu` (single option: unchanged DOM and test id `site-snags-export`).
- Remaining after batch 3: the StandardTable toolbar CSV (the table kit's own layer, folded with the kit work), the Dashboard Share/Export menu fold and the shell merge (both deferred above).

## Batch 1 wiring

- Site page: the task grid's export row is the one `ExportMenu` (current view + site pack); the Documents tab and the Linked tab render `DocumentsPanel` / `LinkedRecordsPanel`.
- Sites list: the view export renders through `ExportMenu` (single option: unchanged DOM).
- Register record drawer: the Documents tab renders `DocumentsPanel`.
- Warehouse item and Daily plan: the history dialog renders `HistoryPanel`.

## Applies / does not apply

- Applies (later batches): the remaining pages with their own export buttons or history views, and the record-level linked-records target once FR-2's record-links read is on main. The template export menu (Sites list, register list) keeps its import entry; folding it into `ExportMenu` is a later batch.
- Does not apply: the Exports centre page itself (the master export dialog is the management screen, not a record tool).

## Rollout

Pure front end; test ids of the moved buttons are unchanged, so the existing tests hold. Batch 2 follows as its own PR.

## Batch 4 wiring (satisfied, no code)

Checked against the code (the `Dashboard` toolbar at the head of the batch 3 branch): the dashboard already has exactly one output menu, "Share" (`dash-share`, panel `dash-share-panel`, the P2 change). Its panel holds the Share link button (`ShareDashboardButton`, `dash-share-link`, `inMenu`), TV mode, copy link, manual items, the export format select (`dash-export-format`), print and the Export button (`dash-export`). There is no second export dialog button, so there is no second menu shell to merge, and the Share link is already inside the one menu.

- Decision (tech lead, 2026-12-01): the intent of batch 4 (one menu, the share link inside it) is met. The Share panel stays as it is; `ExportMenu` is not used there, because its `extra` items are buttons only and the panel also carries a select and links.
- Nothing changes in code, tests, test ids, the share-link API or the export formats. `ShareLinksCard` in dashboard Settings stays the management surface.
- This replaces the earlier "planned" wording of batch 4.

## Batch 5 wiring (planned, after FR-12 settles)

- The StandardTable toolbar CSV renders through `ExportMenu` (single option: unchanged DOM and test id), one change in the table kit that covers every page using the kit, instead of per-page wiring.
- Timing: FR-12's corrective is mid-flight on the table kit's export surface; batch 5 starts once that lands on main, so the kit is not churned twice.
