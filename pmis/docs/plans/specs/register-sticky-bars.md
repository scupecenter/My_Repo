# Register: sticky batch bar and mobile offset

Gap (audit of pages/Register.tsx): the batch edit bar was an in-flow card above the wide grid, so Save all scrolled away. The bulk bar (`sticky bottom-2`) could sit under the fixed mobile tab bar.

Change: the batch bar moves below the wide grid in a sticky wrapper. Both bars use `bottom-[calc(4rem+env(safe-area-inset-bottom))]` below `md` and `bottom-2` from `md` up (tab bar is `min-h-14` plus safe area, `md:hidden`). Start button stays on top. Behaviour, testids and permissions are unchanged. StandardTable and TableStandard are not touched.

Not covered: a card layout for narrow widths (the list stays a scrolling table); RegisterDrawer footer (not audited).
