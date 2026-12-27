# E-signature + Adobe Acrobat Sign (packages 24 + 48)

- Adobe Acrobat Sign is a native provider on the one e-signature connector:
  REST v6 transient-document upload or library document, agreement creation
  with participant sets and merge fields, signing URLs, cancel, reminders,
  combined-document download, webhook registration and client-id verification,
  and cursor-paginated inbound sync.
- Activation is test-gated: save a draft in Settings -> Integrations &
  Connectors, run a successful connection test, then enable within 10 minutes.
  The proof is bound to the exact configuration fingerprint; any field or
  secret change needs a new test, enforced at save, adapter, send and sync.
- Field mapping (standard and custom fields) and the conflict policy
  (manual / external wins / local wins) apply to outbound payloads and inbound
  events on the local envelope.
- Every provider operation writes the delivery audit log with dead-letter
  state and dedupe by idempotency key; retry/backoff scheduling and admin
  requeue live only on the one `automation_event_outbox`
  (`esign.delivery.retry`), never on a parallel queue. Payloads are hashes
  only and secrets stay sealed, never returned or logged.
- Migration 999948 adds `esign_delivery_log` (audit only, no queue state) and
  `esign_sync_state` (FORCE RLS, definer doors only) and emits envelope
  status changes onto the one automation outbox. Off by default.
- Inbound sync applies the provider status and mapped fields to the local
  envelope (unknown statuses are counted, never applied); signer-level Adobe
  events move the signer ledger through the signed callback door and are
  never held as backward conflicts. Due outbox retry rows are claimed and replayed by the
  hourly sweep with the attempt advanced until success or dead-letter.
