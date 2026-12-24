# Support Center, tickets and break-glass (999684, items 118-129 carrier 2)

Administration/Settings > Security > Support Center, plus a top-bar
report-a-problem button and the same button on error screens. Settings are
`support.*` registry keys (company_name/email/phone/whatsapp/working_hours/
portal_url/emergency_note, ticketing, delivery, webhook, roles, diagnostics,
attachment, redact, break_glass) written through the one settings-engine
door; ticketing, delivery, diagnostics and break-glass are off by default.

Tickets carry `TKT-YYYY-XXXX` references, P1-P4 priorities and categories,
and move draft -> sent -> acknowledged -> in_progress -> resolved -> closed
with role gates and audit. Attachments are magic-byte type-checked,
size-capped and virus-scanned (ClamAV when configured, EICAR always;
fail-closed while scanning is required). Diagnostics bundles are redacted
of every secret and previewed before sending. Delivery is email by default
(mail outbox), webhook over TLS with HMAC-SHA256 (secret sealed in the
vault, write-only), air-gapped file, or multi. Events go to the automation
intake/outbox; no private cron.

Break-glass builds on the existing support access (0291, SupportAccess.tsx):
off by default, the customer System Admin activates with step-up + reason,
TTL is capped by `support.break_glass`, revoke ends the session and the
underlying delegation instantly, and every step is audited. This carrier
supersedes the unmerged #1965 ticket draft (3400).
