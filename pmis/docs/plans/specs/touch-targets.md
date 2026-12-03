# Touch targets and focus order on phones

Audit (source): the Shell menu and drawer-close buttons already use `min-h-11 min-w-11`; the tab bar cells use `min-h-14`; `.btn`, `.input`, select and check boxes (the register bars, the top bar's search, export and language buttons, the select boxes) had no minimum.

Change: one rule in `@media (pointer: coarse)`: `.btn` min height 2.75rem (44px); `.btn[aria-label]` (icon buttons) min width 2.75rem; `.input` and `select.input` min height 2.75rem; check boxes and radios 1.25rem. Mouse pointers are unchanged.

Focus order: the tab bar follows the main content in the DOM, so Tab reaches the page before the bar; the drawer moves focus to its close button (`closeRef`); nothing changed there.

Not covered: no render and no screen-reader pass; the 20px check box is still below 44px (the row, not the box, is the real target on register cards); not all icon buttons carry `aria-label`, so some stay narrower than 44px (candidate row).
