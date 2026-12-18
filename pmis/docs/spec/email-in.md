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

`{enabled: false, token_hash: "", allowlist: [], require_auth_results: true}` — everything off by default. Changed only through
`admin_set_email_in` (System Admin, reason 3+ characters, step-up, If-Match, change-only, audited `email_in_settings_update`).
The token is write-only: the settings state answers `has_token`, the audit row never contains it, and sending `token: null`
keeps the token in force, an empty token clears it. Only the SHA-256 digest of the token is stored (`token_hash`), never the clear
token: the door only compares, so it hashes the presented token and compares the two digests. A new token needs at least 16 characters; enabling needs a token in force.

## Audit trail

- Receives: the drafts table itself is the complete receive trail; each accepted message also writes one System Log entry
  (addresses, subject, SPF/DKIM — never the body), because the Audit Log needs a signed-in actor and the gateway has none.
- Reviews: `email_in_draft_review` (before/after, note) in the Audit Log.
- Setting changes: `email_in_settings_update` in the Audit Log.

## Data reset

`email_in_drafts` is KEEP (0152 coverage: `data_reset_plan()` patched, `docs/ops/data-reset.md` row, `pmis_reset_owner`
granted SELECT, UPDATE). Discarding a draft is a review decision, not a reset.

## Review notes (security review)
- The token is compared as SHA-256 digests of both values, so the comparison time does not depend on how many leading characters match. The door is rate limited per address in the API (30 a minute) and in nginx (10 a minute, burst 20, from S-3).
- Size cap: the body is cut at 20,000 characters, subject at 300, addresses at 320. Only plain text fields are accepted: the schema is strict, so HTML parts and attachments are rejected, never stored or scanned. The review page shows the text as plain text.
