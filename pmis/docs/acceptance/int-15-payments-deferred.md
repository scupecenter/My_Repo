# INT-15 Online payment — hidden, closed as optional future (Master decision 804)

Decision (Gemini, Master decision 804): INT-15 is hidden in favour of ERP
plus import templates, and is closed as hidden/optional for the future.
No payment client, webhook, checkout or ledger link is built, and no
Stripe/PayPal/payment tile is shown: there is no payment template in the
connector catalogue (`connector-templates.ts`), and INT-05 shows only
entries whose runtime resolves (`visibleConnectorTemplates()`).

The agreed alternative is live instead: the ERP / OData connector template
(`key: 'erp'`, runtime job `ext_sync`) for system-to-system exchange, and
the identity-stamped Excel import templates through the one Excel gateway
(`apps/api/src/excel/excel-gateway.ts`) for file-based intake.

If later approved as an optional future item, the agreed shape is: hosted
checkout only, signed webhook, idempotent `payment_events`, match to
invoice, refund with four-eyes, licence renewal hook. Acceptance then: a
sandbox payment marks exactly one invoice paid.
