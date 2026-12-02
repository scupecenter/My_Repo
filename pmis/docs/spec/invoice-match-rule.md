# I2: invoice match rule (refuse approving an over-billed invoice)

Status: draft. Contract 0.15.3290 (migration 3290). Stacked on the I1 branch (`build/wh-i1-invoice-match`): it uses `FinanceControlsService.invoiceMatch()`.

## Rule
Setting `finance.invoice_match`, field `block_approval`, **OFF by default**.
- OFF: an over-billed invoice only warns (the I1 panel in the invoice form).
- ON: `POST /registers/invoices/records/{id}/approve` is refused with 422, code `approval_blocked` on `/note`, while the invoice-receipt match of that invoice says `over_billed`. Other transitions are untouched.

## Tolerance, no second copy
The tolerance stays the existing `finance_hub.match_tolerance_pct` (default 5), edited in Settings > Screens > Finance hub. The Paid block stays `finance_hub.block_payment`, unchanged. Nothing in `ui.features` is touched.

## Access
Changed through `admin_set_invoice_match_rule` only: System Admin or an all-regions delegate of `settings` edit, with a reason, step-up, If-Match and an audit row `invoice_match_rule_update`. The card sits next to the Finance hub settings. A part the approver may not view gives a "not visible" match state, which never refuses. No right is widened.

## New schema
Setting key `finance.invoice_match` (guarded, with the settings_guarded_keys triggers) and functions `invoice_match_rule_cfg`, `invoice_match_rule_state`, `admin_set_invoice_match_rule` (EXECUTE for pmis_app, same convention as the other settings functions). No table, column, policy, role or permission key.

## Not in this PR
The logged manual override with a reason (Q7) for the match is not built here. Tests: web card test and sign-in list. API and SQL not run in the builder environment (no database or installed dependencies).
