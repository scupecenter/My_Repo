# INT-15 Online payment — commercial hold (documentation only)

Decision (Gemini): commercially held. No payment client, webhook, checkout or
ledger link is built in this batch, and no Stripe/PayPal tile is shown
(INT-05: only connector entries with a resolving runtime are visible; there is
no payment template in the catalogue).

If later approved, the agreed shape is: hosted checkout only, signed webhook,
idempotent `payment_events`, match to invoice, refund with four-eyes, licence
renewal hook. Acceptance then: a sandbox payment marks exactly one invoice paid.
