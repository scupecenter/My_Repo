# Dashboard fits a 390 px screen

Status (checked against main 2026-12-04): not confirmed. No code or test with a matching name was found; read the code for the current behavior.

Layout only, no behavior change. The "F13" row of Dashboard cards (risk matrix, data quality, decisions, swap and relocation) was one grid column sized to its widest content, so the page scrolled sideways by 39 px at 390 px. The grid now has an explicit single column (`grid-cols-1`) below the `md` breakpoint, so the column is the screen width.

Two tables in those cards were still wider than the narrow column (swap and relocation, scorecard worst parties). Each now sits in a keyboard-focusable scrolling region (`overflow-x-auto`, `tabIndex 0`, `role="group"` and a label from the card title) so the table scrolls inside its card and the page does not.

Checked by the screen gate (`visual-gate.spec.ts`): no sideways page scroll at 390 px and nothing past the screen edge on Dashboard and the command bar; the Dashboard entries are removed from its known-findings list.
