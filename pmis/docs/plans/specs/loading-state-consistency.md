# Empty-state and skeleton consistency on the new screens

Audit (source) of pages/settings: 92 files use the shared `QueryFallback`; 8 cards printed a bare `<p>` for loading (no `role="status"`, no `aria-busy`, no test id, no retry on an error): DashNumberFormat, DashboardScreen, DashCompareAll, ExpiryRadar, DashDefaultFilter, DashKeyboard, DashEmptyState, DashPrint. They now use `QueryFallback` with a `-loading` test id (the card's own prefix).

The new screens of the mobile work have no empty state or skeleton of their own: they reuse the screens' existing ones (ResponsiveTable changes only the table markup, the card layout keeps the screens' empty rows). Other single-line loading paragraphs inside conditional rows (for example CustomRegisters) are left as they are, a candidate row.

Not verified: a rendered check.
