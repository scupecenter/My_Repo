# Stripe/PayPal disputes (package 41, migration 999763)

Inside carrier #4067 beside the existing checkout, settlement, refund,
idempotency and sealed seller key in Settings: dispute states
open/under_review/won/lost/accepted for Stripe `charge.dispute.*` and
PayPal `CUSTOMER.DISPUTE.*`, evidence deadline, respond/accept verdicts,
state recorded into `automation_event_outbox` + audit only (no parallel
ledger), settings `payment.disputes` OFF by default. Catalog/download/
remote update live in carrier #3345 (package 41 marketplace side, 999762).
