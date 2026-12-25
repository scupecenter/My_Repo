# Support Centre, tickets and break-glass (9704, items 124-129)

Administration > Settings > Security > Support Centre, plus a report button
in the top bar and on error screens for authorized roles only (403
otherwise). Contact details come from `support.*` settings only
(company_name/email/phone/whatsapp/working_hours/portal_url/emergency_note);
ticketing and break-glass are off by default, delivery defaults to email,
and every key is declared in the settings registry and written through the
one settings-engine door with reason, step-up and audit.

Tickets carry `TKT-YYYY-XXXX` references, P1-P4 priorities and categories,
and move draft -> sent -> acknowledged -> in_progress -> resolved -> closed
through a database state machine. Attachments are magic-byte type-checked
against their declared type, size-capped (`support.max_attachment_mb`),
EICAR-refused always, and ClamAV-scanned when configured (infected or
scanner-unavailable fail-closed refusals are never stored). Diagnostics are
secret-redacted and previewed before sending. Delivery is email by default
(mail outbox), HMAC-SHA256 webhook with the secret sealed in the Secret
Vault and an SSRF guard, air-gapped file, or multi; failures are recorded
per channel, dead-lettered after 3 attempts, retryable, with a file
fallback always available. Events go to the support_events Outbox and the
Automation Tower intake; no private cron.

Break-glass rides the existing SupportAccess delegation (0291) — no
parallel system: `support.break_glass_enabled=false` by default, TTL capped
by `support.break_glass_max_ttl_hours`, ticket reference required by
default, the gate is checked in the database before the grant, expiry and
revoke close it, and `support.access_opened/expired/revoked` are audited.

Loser-diff fold (#4418 into this carrier #4417): attachment virus scanning is
fail-closed always (no scanner / scanner down / infected refuse the upload;
`unscanned` is never stored, enforced in the API and the database door);
break-glass rights must be in `support.break_glass_allowed_rights` (empty
refuses every grant) and a grant whose break-glass record fails is revoked
before the failure surfaces (no live unrecorded grant). Delivered tickets
carry their attachments: webhook and air-gapped file include attachment
bytes (`content_base64`, clean-scan only); email carries the manifest and the
file fallback carries the bytes. `support_events` rows are delivered to the
Automation intake with the correct jsonb-subject signature and stamped
`processed_at` on success; `support_events_consume` retries the rest.

Gap-4 loser-diff fold (continued): from #4418, folded now — the top-level
`AppErrorBoundary` (render crash lands on an error screen with the same
report-to-support button, no stack/message/secret shown) and diagnostics
redaction of phone numbers and long-hex key/hash blobs (dates and
versions stay readable), with a negative unit test. Not folded,
superseded: #4418's separate support-center module/settings shape and
BreakGlassPanel/ReportProblem components — the same doors live here as
settings/support-centre + SupportCentre/SupportReportButton over the
existing SupportAccess delegation, so no parallel system is created.
