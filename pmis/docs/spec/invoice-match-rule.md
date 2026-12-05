# I2: invoice over-receipt rule (warn or block)

Status: draft. Contract 0.15.3290 (migration 3290). Stacked on the I1 branch (`build/wh-i1-invoice-match`, #1953): it uses `FinanceControlsService.invoiceMatch()`. Merge #1953 first, then retarget to main.

## Rule
A rule of the Invoices register on the existing register rules screen (Settings > Register rules, migration 0430): `over_receipt_block`, **OFF by default = warn**.
- OFF: an over-billed invoice only warns (the I1 panel in the invoice form).
- ON: `POST /registers/invoices/records/{id}/approve` is refused with 422, code `approval_blocked` on `/note`, while the invoice-receipt match of that invoice says `over_billed`. Other transitions are untouched.

## Tolerance, no second copy
The tolerance stays the existing `finance_hub.match_tolerance_pct` (default 5, Settings > Screens > Finance hub), which the 3-way match already uses. The Paid block stays `finance_hub.block_payment`. Nothing in `ui.features` is touched.

## Override (Q7)
With the rule ON, a System Admin (or settings delegate) can approve an over-billed invoice by sending `match_override_reason` with the approve call. `invoice_match_override_log` checks that right in the database, requires the reason and writes the audit row `invoice_match_override`. Anyone else is still refused. Only the approval block can be overridden; the match figures stay computed.

## Access
The rule is edited through `admin_register_rules` only (System Admin or a delegate of fields edit, reason, If-Match, audit `register_rules`). This migration adds no writer. A part the approver may not view gives a "not visible" match state, which never refuses. No right is widened.

## New schema
The catalogue entry (the function `register_rule_catalogue` is patched in place) and one function, `invoice_match_override_log` (audit only, EXECUTE to pmis_app). No table, column, policy, role or permission key. No new endpoint, setting key or web card: the rules screen lists the rule from the catalogue.

## Tests
`apps/api/test/invoice-match-rule.test.ts` (rule default, catalogue, function). API and SQL were not run in the builder environment (no database or dependencies).
