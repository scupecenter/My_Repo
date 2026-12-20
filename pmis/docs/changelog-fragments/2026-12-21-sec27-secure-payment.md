# SEC27-20261221-01 — Secure payment (on top of activation 33/50, carrier #4067)

- Every gateway (Stripe, PayPal, generic https) is configured, enabled and disabled
  on its own in Settings → Data → Activation, and its test and production
  environments are separate slots with separate sealed secrets (per-slot AAD
  `payment:gateway:<provider>:<environment>`), webhook secrets, limits and
  3D Secure policy. PayPal test is the sandbox host only; a recognisable Stripe
  test/live key in the wrong environment is refused. Enable still requires a
  passing real connection test in that environment; rotation and revocation act
  on one slot and never disturb the others.
- Checkout names its gateway/environment when several are enabled, enforces the
  slot's amount (minor-unit min/max), currency allowlist and country allowlist on
  the server from the invoice record, requests 3D Secure per policy
  (required / when supported / off), and records provider, environment and
  3D Secure policy on the invoice. Settlement, status query, refund and cancel
  always use the slot that took the money.
- Signed webhooks exist per slot (`POST /settings/payment/webhook/{provider}/{environment}`,
  legacy route kept): signature and timestamp verified, event ids deduplicated
  (replay changes nothing), a slot mismatch settles nothing, and amount, currency
  and state are matched on the server — mismatch records an exception, never a
  paid invoice.
- Refund (full or partial, accumulating) and cancel of a pending checkout are
  initiated from Settings with admin permission, step-up, explicit confirm,
  reason and audit (`payment_refund` / `payment_cancel`); provider calls carry
  deterministic idempotency keys.
- Failure, refund/cancel refusal, webhook refusal and settlement-mismatch alerts
  go to the System Admins through the central notifications, with audit rows.
- Card data is never accepted or stored: hosted checkout only, and any
  card-shaped field in a payment request is refused before parsing
  (`card_storage: never` in the settings answer).
