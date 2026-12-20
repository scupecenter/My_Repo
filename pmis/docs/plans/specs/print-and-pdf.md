# Print or save as PDF of any record or view (E15)

Status: built (migration 0925, contract 0.15.925).

## What already exists
`PrintSheet` and `PrintButton` (the one A4 print layout, honouring the export lock through `useDownloadGate`), the `print.*` texts, and the print rules in `styles/index.css`.

## The gap
No list, view or record could be printed or saved as PDF from its own screen.

## What this adds
- `lib/printPage.ts`: opens the print dialog with a head and a foot. A view prints the live page. A record is copied into a print-only sheet (typed values copied with it) and everything else is hidden. Both are removed again on `afterprint`.
- `components/PrintAction.tsx`: `usePrintAction()` gives a More-menu item for a view; `PrintRecord` wraps a record with a labelled printer button (tip and aria-label).
- More menus of Register lists, Site Master, the task grid and Daily Plan; the record page and side panel of a register record; the side panel of a task.
- Rollout to every screen (E15d, no new setting, no migration): the top bar of the shell has a Print / Save as PDF button (`topbar-print`) on every screen, so no list, view or record page is left without it. It prints the live page through the same engine, with the page's own first heading as the title (the product name when a page has none). Screens that already had their own button keep it. The dashboard, report pages and Settings print through the same engine; the dashboard keeps its own print rules in the card tools.
- Settings > Screens > Interface > Print and PDF: the section `print` of the guarded `ui.features` setting (orientation for views, orientation for records, printed-by line, foot notes EN/AR). Migration 0925 patches `ui_features_seed()` and `ui_features_validate()` in place and is idempotent.

## Choices
- The browser dialog, no new library: Save as PDF is in it and the file never leaves the device.
- Export lock applies, because the file is built from data on screen.
- No rights logic: a person can print only what the screen already shows them.
