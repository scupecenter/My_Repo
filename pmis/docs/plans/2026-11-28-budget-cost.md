# Budget and cost tracking (0673, contract 0.15.673)

Status: built as a draft PR. Item approved by the owner (relayed 2026-11-28).

## What it does
- Setting `finance.budgets`: `{currency, lines: [{scope: site|party, ref, planned, note?}]}`, up to 500 lines, one per site or contractor. Edited in Settings > Screens > Finance hub with a reason; audited as `finance_budgets_update`.
- `GET /finance-hub/budget`: per line planned, actual, paid, open, left, used %, over. Actual = current invoices of the Invoices register that are not Cancelled, by the invoice's site and by `supplier_party_id` (read only). Rows follow the caller's regions of the Invoices register.
- Finance hub: a Budget card (EN/AR), left out when there are no lines.

## Choices (proposals, recorded)
- A guarded setting instead of a new table: no reset-plan change.
- Currency is one per set (default LYD, the currency of the Invoices register).
- No new widget switch in the Finance hub setting (that would change the ui.features section); the card shows only when lines exist.

## Out of scope
Per-line time phasing, and Earned Value (next item, uses these lines). Invoice triggers, `supplier_party_id` and `invoice_supplier_options()` are not touched.

## Earned Value (0.15.594, no migration)
Site lines: progress = approved share of the milestone-counting tasks of the site (same rule as the site map); EV = planned x progress; CPI = EV / actual (null while nothing is spent); EAC = planned / CPI; VAC = planned - EAC. Contractor lines have no progress and show dashes. Computed by the API on read, nothing stored.

## Earned Value, second part (0.15.1369, no migration)
Done earlier: CPI, EAC and VAC on site lines. Added here:
- Planned value (PV) = planned x the share of the schedule window passed today. The window is a straight line from the earliest task start (planned start, else actual start) to the latest task finish (planned date, else due date) of the line's milestone-counting tasks. No window (no dates, or finish not after start) gives no PV and no SPI. SPI = EV / PV.
- Contractor lines now have progress, EV, CPI, EAC, VAC, PV and SPI, from the milestone-counting tasks whose `external_party_id` is that contractor. A contractor with no such tasks shows dashes.
- `regions`: the site lines rolled up by the site's region. Lines whose progress is unknown stay out of the sums and are counted in `lines_without_progress`.
- `trend`: 12 month ends (the last is today), the site lines together: PV, EV and the cumulative actual cost. EV at a past month end counts a task approved on or before that date (`approved_date`); an approved task with no approval date counts from today only. Invoices with no valid date fall in the last point, so the last point equals the site total.
- Arithmetic is in `finance-hub/earned-value.ts` (no database) with `test/earned-value.test.ts`.
- Limits to know: the planned-value line is the straight line the owner chose, not a cost-loaded schedule; a task with no dates does not move the window; contractor EV reads tasks across all sites, so a contractor budget line that covers only some of its sites will read high or low against its progress.
