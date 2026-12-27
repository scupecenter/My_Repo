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
- Every provider operation writes the delivery log with retry/backoff,
  dead-letter, dedupe by idempotency key and admin requeue; payloads are
  hashes only and secrets stay sealed, never returned or logged.
- Migration 999948 adds `esign_delivery_log` and `esign_sync_state`
  (FORCE RLS, definer doors only) and emits envelope status changes onto the
  one automation outbox. Off by default.
- Inbound sync applies the provider status and mapped fields to the local
  envelope (unknown statuses are counted, never applied); signer-level Adobe
  events move the signer ledger through the signed callback door and are
  never held as backward conflicts. Due delivery rows are replayed by the
  hourly sweep with the attempt advanced until success or dead-letter.
