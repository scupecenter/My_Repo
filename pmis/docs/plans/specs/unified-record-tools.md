# FINAL-U3: one shared Export / History / Documents / Linked-records panel (batch 1)

Front end only: no migration, no contract change, no grant or permission change.

## The shared set — `apps/web/src/components/RecordTools.tsx`

- `ExportMenu`: the one Export button and options. Given the applicable options of the page (current-view export through the exports service, visible-rows CSV, site pack), a single option renders that option's button exactly as before (same test id, same DOM); two or more open one menu under one Export button. The options are the existing `ExportViewButton`, `ExportCsvButton` and `SitePackButton`, which now take an optional `className` (and the CSV button an optional `label`) so they sit in a menu unchanged in behavior.
- `HistoryPanel`: the one History panel (the existing `HistoryDialog`): who changed which field from what to what, newest first, Restore through the normal writer.
- `DocumentsPanel`: the one Documents panel, keyed by target — a register record (its own slots, plus the slots of the task it is the source of) or a site (its slots by stage). Same upload, versions, withdraw, download and audit everywhere.
- `LinkedRecordsPanel`: the one Linked-records panel, keyed by target — today the site target (the registers with records at the site and the records they point to through the declared links, read only).

Nothing here is a parallel implementation: each piece delegates to the existing exports service, audit history, document slots and site-linked read.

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
