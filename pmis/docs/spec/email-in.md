# Email-in (N-064, migration 0901, contract 0.15.901)

Inbound mail staged as review drafts. Settings > Security > Email-in (System Admin only).

## Flow

1. The workspace owns a dedicated inbound address. A mail gateway accepts mail for it and POSTs each message to
   `POST /email-in` with the shared token (no session; the door is public and rate limited per address like `POST /csp-report`).
2. The database accepts the message only while the `mail.email_in` setting is enabled, the sender is on the allowlist
   (a full address or `@domain`), and — while `require_auth_results` is on — the SPF and DKIM results the gateway saw are
   both `pass`. Each refusal is a distinct error: `email_in_disabled`, `email_in_unauthorized`, `email_in_sender_blocked`,
   `email_in_auth_failed`.
3. An accepted message becomes one row of `email_in_drafts` (from, to, subject, body, SPF/DKIM, received time). It is never
   a register record. A repeat Message-ID answers the existing draft (`dedup: true`).
4. A System Admin reviews the drafts in Settings > Security > Email-in: discard with a note, or create the issue through
   the ordinary new-record form (the ordinary permission and intake-triage path decides, 0019/0340) and mark the draft
   converted, optionally naming the issue record id.

## Setting `mail.email_in`

`{enabled: false, token: "", allowlist: [], require_auth_results: true}` — everything off by default. Changed only through
`admin_set_email_in` (System Admin, reason 3+ characters, step-up, If-Match, change-only, audited `email_in_settings_update`).
The token is write-only: the settings state answers `has_token`, the audit row never contains it, and sending `token: null`
keeps the token in force. Enabling needs a token of at least 16 characters.

## Audit trail

- Receives: the drafts table itself is the complete receive trail; each accepted message also writes one System Log entry
  (addresses, subject, SPF/DKIM — never the body), because the Audit Log needs a signed-in actor and the gateway has none.
- Reviews: `email_in_draft_review` (before/after, note) in the Audit Log.
- Setting changes: `email_in_settings_update` in the Audit Log.

## Data reset

`email_in_drafts` is KEEP (0152 coverage: `data_reset_plan()` patched, `docs/ops/data-reset.md` row, `pmis_reset_owner`
granted SELECT, UPDATE). Discarding a draft is a review decision, not a reset.
