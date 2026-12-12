# Visual accessibility V10: keyboard-reachable scrollable regions

The shared table, grid and board scrollers (StandardTable, LogTable, WideTable,
DocumentsGrid, RegisterGrid and BoardGrid) are now keyboard-focusable
(tabIndex 0) with an accessible label and a visible focus ring, so a region
that scrolls sideways or vertically can be reached and scrolled by keyboard
even when its content has no focusable element. Existing display settings
(density, size, alignment, wrap, zebra and the other display attributes) are
unchanged and still apply; keyboard reachability is not gated by a setting.
The a11y e2e gate now runs axe's scrollable-region-focusable rule explicitly
and fails on it at any impact.
