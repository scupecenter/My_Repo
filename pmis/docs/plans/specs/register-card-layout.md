# Register: card layout on narrow screens (REG-CARD)

Gap (audit of pages/Register.tsx): the list is a wide table with horizontal scroll on a phone.

Change: CSS only, below 768px (the `md` breakpoint where the tab bar shows). Rows (`.reg-card`) become wrapped flex cards; each cell shows its column label (`data-label`, from the same `label()` the header uses) above the value; the table header (`.reg-head`) and the row number are hidden; the pinned-column styles and the list min-width are overridden. The select box stays first on each card. Row click, keyboard, test ids, colour rules and selection are unchanged. At 768px and wider nothing changes.

Select-all: the header checkbox is hidden with the header, so a select-all row (`register-select-all-narrow`, same handler) shows above the cards below 768px.

Not covered: the other layouts (board, calendar, timeline) and other tables; StandardTable and TableStandard are untouched. No browser render was done.
