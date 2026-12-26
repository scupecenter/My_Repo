# Support Centre, tickets and break-glass (items 124-129, migrations 9704 + 999683)

- Administration > Settings > Security > Support Centre over the existing
  SupportAccess delegation (0291) and G-17/#1965 surface; report button in the
  top bar and on error screens for authorized roles only.
- Tickets TKT-YYYY-XXXX, P1-P4, categories, type/size/ClamAV-scanned
  attachments, secret-redacted diagnostics previewed before sending, states
  draft->sent->acknowledged->in_progress->resolved->closed.
- Delivery email (default) / HMAC webhook (secret sealed in the Secret Vault)
  / air-gapped file / multi; failures recorded, DLQ after 3 attempts, file
  fallback always available.
- Break-glass: off by default, TTL cap 24h, ticket reference required, expiry
  closes it; events support.ticket_created/sent/send_failed and
  support.access_opened/expired/revoked via the support_events Outbox and the
  Automation Tower intake (no private cron).
- support.* settings-engine keys; contact details from settings, no hardcode.
- Folded from #4418: fail-closed attachment scanning, break-glass rights allowlist + revoke-on-record-failure, attachments delivered with the ticket, Outbox `processed_at` consumer.
