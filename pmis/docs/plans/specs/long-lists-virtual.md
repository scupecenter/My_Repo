# Virtualize long lists (N-022)

Decision (Ahmed, relayed 2026-11-28): use `useVirtual` in the remaining long lists.

## Design
`useVirtualRows(count, rowH, from, viewport)` in `components/useVirtual.ts` wraps the existing `useVirtual`. Up to 150 rows it returns the full range and no scroll handler, so short tables and every existing test are unchanged. Above it, it returns the window and the top and bottom spacer heights. Applied to the register Grid view (`RegisterGrid`), the documents grid (`DocumentsGrid`) and the security log (`SecurityLog`). In the security log the table gets a 70vh scroll box with a sticky header only in the windowed mode.

Second stage: the same `useVirtualRows` windows `StandardTable` itself, so every detail-screen table (the warehouse item table and every similar table) is covered in one place, plus the three lists that can pass the threshold on their own request: the announcements list (up to 200), the warehouse demand table (uncapped) and the comparison diff list of a master import (up to 200). Each gets the same 70vh scroll box with a sticky header only in the windowed mode; the spacer rows span the column count.

## Connections
Registers (Grid view), Settings (none), hub D55 (none), gear/quick access (none), links/relations (none), rights (none, read-only rendering), templates (none), auto-fill/automation (none). EN/AR and RTL unchanged (spacer rows carry no text).

## Not in scope
The site master grid keeps its own paging. Tables with expandable rows (`rowExpand`) or multi-line cells are windowed too: a row taller than its estimate only makes the scroll bar length approximate, never wrong in content. The log pages with "load more" are bounded already.
