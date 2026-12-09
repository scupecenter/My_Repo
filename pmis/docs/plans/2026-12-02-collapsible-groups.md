# N-068 — collapsible groups and sections (2026-12-02)

Master-list row N-068: collapsible group headers in the register grouped board/pivot and collapsible Site-page sections, wired to the existing collapse/expand-all quick-toggle of the navigation gadgets (#694), each configurable in Settings, default unchanged.

## What this adds
- `lib/navGadgets.ts`: new gadget keys `group_headers` and `site_sections` (both default on, so the current layout is unchanged); the collapse/expand-all gadget also broadcasts a `SECTIONS_EVENT` consumed by the new `useSectionsAll` hook so non-`details` surfaces (board columns) follow the same toggle.
- `components/Board.tsx`: each column header gains a fold arrow (aria-expanded, reuses the `nav.collapse`/`nav.expand` labels); a folded column renders a stub cell (no drag targets); collapse-all folds every column.
- `components/CollapsibleSection.tsx`: a native `<details open>` section wrapper used on the Site page for the summary, timeline (Gantt), identity, pending-changes and fields panels. When its switch is off it renders a plain wrapper — content always open, exactly as before. Being native details, the panels also follow the page-level collapse-all gadget from #694.
- Settings > Interface renders the two new switches generically from `NAV_GADGET_KEYS` — no settings-page change needed.
- i18n: `ui.gadget_group_headers(_hint)`, `ui.gadget_site_sections(_hint)`, `site.sec_*` in EN and AR.

## Register pivot note
The register pivot renders one table row per group value and has no expandable sub-rows, so there is no group header to fold; the pivot is intentionally unchanged. The register grouped surfaces with real groups are the board columns (this PR).

## Tests
- `components/CollapsibleSection.test.tsx` (2): open details by default with title; plain always-open wrapper when the switch is off.
- `lib/navGadgets.test.ts` unchanged and green (defaults extended, no behavior removed).
