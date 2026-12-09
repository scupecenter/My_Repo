# Virtualize long lists (N-022)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Decision (Ahmed, relayed 2026-11-28): use `useVirtual` in the remaining long lists.

## Design
`useVirtualRows(count, rowH, from, viewport)` in `components/useVirtual.ts` wraps the existing `useVirtual`. Up to 150 rows it returns the full range and no scroll handler, so short tables and every existing test are unchanged. Above it, it returns the window and the top and bottom spacer heights. Applied to the register Grid view (`RegisterGrid`), the documents grid (`DocumentsGrid`) and the security log (`SecurityLog`). In the security log the table gets a 70vh scroll box with a sticky header only in the windowed mode.

## Connections
Registers (Grid view), Settings (none), hub D55 (none), gear/quick access (none), links/relations (none), rights (none, read-only rendering), templates (none), auto-fill/automation (none). EN/AR and RTL unchanged (spacer rows carry no text).

## Not in scope
Tables with expandable rows or variable row heights (`StandardTable` with `rowExpand`, the site master grid) keep their own paging or "load more"; the log pages with "load more" are bounded already.

## Done (verified 2026-12-09)

- useVirtualRows wrapper with the 150-row threshold and spacer heights: apps/web/src/components/useVirtual.ts.
- Applied to the register grid, the documents grid and the security log with the windowed scroll box: apps/web/src/components/RegisterGrid.tsx, DocumentsGrid.tsx, apps/web/src/pages/SecurityLog.tsx.
