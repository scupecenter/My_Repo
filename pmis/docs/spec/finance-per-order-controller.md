# Finance per order (FINAL-H1)

Contract 0.15.1066. No migration. Derived, read only.

## What it does
`GET /finance-hub/orders` returns one row per approved, current, not Cancelled order of the Procurement register:

- budget: the Contract Quantities lines of the order, quantity times unit price (null when none has a price or the caller cannot view that register);
- committed: `po_value` of the order (migration 1054). Another currency is not converted, committed is null and the row says so;
- invoiced: invoices not Cancelled that name the order;
- advances: net approved advances that name the order (disbursed minus returned settlements), the same rule as the site budget;
- spent = invoiced + advances, remaining = committed - spent.

Flags: committed above budget, spent above committed, no order value. Nothing is blocked (the payment switch of the finance controls stays the only gate).

## Fills the invoice and the advance
Each row has two links, Invoice and Advance. They open the register form as a new record with the order chosen (`procurement_record_id`) and the amount still open (remaining, when above zero) in the invoice `amount` or the advance `requested_amount`; an advance opens as type Advance. The PR No., PO / WO No. and contractor then come from the order as on any invoice or advance. Nothing is saved until the person submits, and the usual rights, approvals and the payment switch apply unchanged.

## Where it shows
Inside the Finance controls card of the Finance hub (widget `controls`, Settings > Screens > Finance hub). No new widget key, so the existing toggle hides it.

## Access
The list needs the Procurement view; each column needs its own register view and uses the region rule of that screen. A caller without Procurement gets null and no table.

## Not included
A per-order budget setting, currency conversion.
