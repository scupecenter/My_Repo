# Stripe/PayPal disputes (package 41)

Inside carrier #4067 beside the existing checkout, settlement, refund,
idempotency and sealed seller key in Settings: native dispute list
(cursor-paged), accept/evidence actions and webhook recording through
`payment_dispute_record` (migration 12424) into the invoice record + alert,
states open/under_review/won/lost/accepted/closed for Stripe
`charge.dispute.*` and PayPal `CUSTOMER.DISPUTE.*`. Catalog/download/
remote update live in carrier #3345 (package 41 marketplace side, 999762).
