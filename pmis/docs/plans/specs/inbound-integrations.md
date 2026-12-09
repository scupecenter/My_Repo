# Inbound integrations (contract 0.15.4084, links review gap 12)
Status: backend built in this PR; the Settings screen is the stacked PR after it. Additive. Off by default. Opens ENTRY DRAFTS only: never submits, never approves, never writes an approved record.

## What
- A source (Settings, admin.settings): code, the register it feeds, optional record type and site, a per-source field map (external key or dotted path -> typed register field), daily cap, rate per minute, optional IP allowlist. New sources start switched off and in dry run.
- Signing keys per source, up to 3 active at once (rotation without a gap: add the new key, switch the sender, revoke the old one). A key is revoked, never deleted; revoking the last key switches the source off. The secret is created by the server, encrypted with the existing key (AES-256-GCM, key row id as authenticated data), shown once, never returned again.
- Receiver `POST /api/v1/inbound/{code}` (public, no session). Headers `X-GSDN-Key`, `X-GSDN-Timestamp`, `X-GSDN-Nonce`, `X-GSDN-Signature = sha256=hex(HMAC-SHA256(secret, "<timestamp>.<nonce>.<raw body>"))`. Checks, cheapest first: per-address limit, source exists and is on, address allowlist, timestamp within 5 minutes, known active key, constant-time signature check, nonce never used before for the source (replay), per-minute rate, daily cap. Any failed check answers 401 (replay 409, rate and cap 429) and is logged with the reason; the caller is not told which check failed.
- Draft: the map is applied (text, number, date, list and yes/no fields; each value checked against its field type; nothing mapped is a 422). One entry draft per accepted request through `fa_new_draft`.
- Log: every request of a known source, accepted and rejected (never the secret, never the signature); rejected rows are capped at 2000 per source and day.
- Retry queue: a draft that fails for an unexpected reason is retried with back-off (1, 3, 9 minutes, then 27) up to 5 tries, then dead; a person can retry a retry or dead request that still holds its body.
- Test button: maps a sample body with the source's map and shows what a draft would carry; writes nothing.

## Reuse
`admin.settings` (no new permission key), the outbound destination pattern (encrypted secret, admin doors, audited, reason), `fa_new_draft`, the existing API job timer, `data_reset_plan` (sources and keys KEEP, requests are a log). The raw request body is kept next to the parsed one (`rawBody` in the app factory) because the signature covers the exact bytes.

## Screen
Planned (the stacked screen PR, not on main yet): Settings > Alerts > Inbound for system administrators: add and edit a source, switch it on or to dry run, create a key (the secret is shown once), revoke a key, view the request log and retry, and test a sample body against the field map. Every change asks for a reason.

## Not covered
- Updating an existing record: inbound requests only open drafts.
- The notice to entry holders that `fa_new_draft` sends: a job context has no region, so no notice is sent; drafts appear in the register's Data Entry list.
- Fields of type user or external team cannot be mapped.
- Attachments and files.

## Tests
`test/inbound-signing.test.ts` (pure: signature, window, nonce), `test/inbound-integrations.test.ts` (DB: validation, off by default, dry run, replay, caps, live draft, log, allowlist, key revoke).
