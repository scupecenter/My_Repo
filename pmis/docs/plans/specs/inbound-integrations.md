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
Settings > Alerts > Inbound (system administrators): add and edit a source, switch it on or to dry run, create a key (the secret is shown once), revoke a key, view the request log and retry, and test a sample body against the field map. Every change asks for a reason.

## Extensions (migration 4085)
- **Update existing records.** A source has a handling: open an entry draft (default) or stage a change (`propose_change`) with a match field that is in its field map. A push finds the one current record of the register whose value in that field equals the pushed value (several or none: rejected, `ambiguous_match` or `no_match`; a body without the key: `no_match_key`). The change is staged in `inbound_proposals`; the push itself never writes to a record, because a job has no signed-in person. A system administrator applies or declines each staged change on the screen. Applying edits an open entry record in place, or opens a new version of an approved record and edits that (never submitted by this feature), under the administrator's own rights (`reg_save_record`). A record in review, or one that is no longer the current version, makes the change stale. A dry run logs the match and stages nothing.
- **User and external team fields.** A user is named by e-mail address (one active account), a team by its name (one active team). Anything else is rejected (`unknown_user`, `unknown_team`).
- **Entry holder notice.** `fa_new_draft` is given the site's region and notifies the entry holders of the register row; a row with nobody notifies nobody and the draft is in the Data Entry list.

- **Attachments (migration 4086).** The JSON body is capped at 100 kb, so each file goes in a second signed request to `POST /inbound/:code/files` (raw bytes, 8 MB, content type `application/octet-stream`). Headers: the usual key, timestamp, nonce and signature, plus `X-GSDN-Request` (the nonce of an accepted push of that source, at most a day old), `X-GSDN-Filename` (URL-encoded), `X-GSDN-Sha256`. The signature is the HMAC-SHA256 of `<timestamp>.<nonce>.<push nonce>.<sha256 hex of the bytes>`. The API checks the signature, the hash, the key, the address allowlist and the content type (`sniff`, by content) before the file is kept. At most 5 files and 20 MB per push and 500 files per source per day. The file is only HELD in `inbound_files`; it is not in the Document Library. An administrator picks a document slot of the record and attaches it through the normal record upload under their own rights (size, format and holder checks apply and can refuse it), or discards it. Held files not decided in 30 days are removed by the retry timer. A source in dry run, a rejected push or an update-mode push has no draft, so it takes no files.

## Not covered
- Nothing from the approved full version is left out. Only `create_draft` and `propose_change` exist as handlings; a push never deletes or approves anything.

## Tests
`test/inbound-signing.test.ts` (pure: signature, window, nonce), `test/inbound-files.test.ts` (DB: held file, limits, discard), `test/inbound-extensions.test.ts` (DB: staged change, no match, decline, apply, user mapping), `test/inbound-integrations.test.ts` (DB: validation, off by default, dry run, replay, caps, live draft, log, allowlist, key revoke).
