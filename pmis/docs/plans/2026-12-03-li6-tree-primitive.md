# Plan: shared Tree primitive and sidebar cleanup (LI-6, DS-5)

1. `components/Tree.tsx`: `TreeToggle` (button with aria-expanded and a full label; arrow keys open and close, swapped in RTL), `TreeChevron` (one arrow, mirrors in RTL, no motion when reduced), `TreeGroup` and `TREE_INDENT`.
2. Sidebar: Favourites, Pinned records and Recent become collapsible `NavSection`s, state saved per person on the device; Recent holds pages and records; a page already in Favourites is not repeated in Recent.
3. Tests: sidebar ids kept (`nav-recent`, `nav-pinned-records`, `rec-clear`, `nav-pin-*`).
4. Rest of LI-6: `TreeToggle` hit area 32 px; `TreeCount`; `TreeActions` (show on hover or focus, always on touch); `useTreeOpen` (open branches saved per person on the device); `useScrollToActive`; `Tree` (role=tree). The sidebar sections show a count. Every place that opens a branch already uses `TreeToggle`, so they all get the bigger target.
5. Not in this change: the tree grid (V-2) adopts the primitive when it rebases. No API, migration or permission change.
