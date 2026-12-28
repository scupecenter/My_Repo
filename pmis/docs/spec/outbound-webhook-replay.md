# Outbound webhook replay expiry (ARCH46-27)

Status: built on the outbound engine (no second webhook engine). The generic inbound receiver already enforces
timestamp + nonce + signature + dedup (migration 9996); this closes the outbound side, whose signature covered
only `<timestamp>.<body>` and carried no nonce or delivery id, so a captured delivery could be replayed at a
receiver forever and a retry could not be told from a new event.

## What every delivery attempt sends

| Header | Value |
|---|---|
| `x-workspace-timestamp` | Unix seconds of this attempt |
| `x-workspace-nonce` | 16 random bytes, hex; fresh per attempt, never reused |
| `x-workspace-delivery` | The delivery queue row id; stable across retries of the same delivery, unique per delivery |
| `x-workspace-signature-version` | `2` |
| `x-workspace-signature` | `sha256=` + hex HMAC-SHA256, keyed with the destination secret, over `<timestamp>.<nonce>.<delivery>.<raw body>` |

The legacy headers that signed only the timestamp and body are no longer sent: a receiver that kept accepting
them would stay replayable.

## Receiver contract

1. Refuse a timestamp more than 300 seconds from the receiver clock in either direction
   (a receiver may tighten the window to 60-900 seconds, never widen past 900).
2. Recompute the signature over the raw body and compare in constant time. The nonce and the delivery id are
   inside the signature, so neither can be swapped on a captured request.
3. Dedup on `x-workspace-delivery`: remember each id for at least the replay window plus the sender retry horizon
   and answer a repeat with success without applying it twice. A retry of the same delivery keeps the id and
   gets a fresh timestamp and nonce, so it passes step 1 and is caught here, not by expiry.
4. A refused delivery reveals nothing beyond the refusal; the sender retries on its existing schedule and the
   delivery log in Settings shows every attempt.

The sender signs in `apps/api/src/integrations/outbound.service.ts` (`webhookDeliveryHeaders`); steps 1-2 are the receiver's check.

## Settings and relations

No new setting and no new engine: the destination, its sealed secret, its event kinds, the kill switch, the
retry schedule and the delivery log are the existing Settings > Outbound ones. Rotating a destination secret
invalidates captured deliveries signed with the old secret at once. Chat (Slack/Teams) destinations are
unchanged: their URL is the secret and the body is the notice title only. The GitHub inbound webhook keeps its
provider signature plus delivery-id dedup; the generic inbound receiver keeps its 9996 contract.

## Every webhook surface (ARCH46-27 completion)

| Surface | Signature | Timestamp/nonce | Dedup / replay effect |
|---|---|---|---|
| Outbound webhook destination | HMAC over `<ts>.<nonce>.<delivery>.<body>` | fresh per attempt, 300s window | stable delivery id |
| Custom channel (`hmac_sha256`) | HMAC over `<ts>.<nonce>.<delivery key>.<body>`; header names are definition settings (`timestamp_header`/`nonce_header`/`delivery_header`/`auth_header`) | fresh per attempt | stable delivery key |
| Generic inbound receiver | HMAC over `<ts>.<nonce>.<body>` (9996) | per-source window setting `replay_window_seconds` (60-900, default 300) in Settings, nonce stored permanently (stronger than a retention expiry) | nonce + key dedup in the database, rejections logged |
| ERP/tracker sync + e-sign callback | HMAC over `<ts>.<nonce>.<body>` (`x-workspace-timestamp`/`x-workspace-nonce`), required by default | window `webhook_replay_window_seconds` (60-900, default 300) and nonce retention `webhook_nonce_retention_seconds` (900-2592000, default 86400) in Settings; `webhook_require_fresh=false` is the only legacy opt-out | nonce claimed once in `webhook_nonces` (999947, hash only, pruned at expiry): a replay inside the window is 409; body-hash dedup (sync) / terminal-state door (e-sign) keep a new-nonce retry idempotent; claims and refusals audited |
| Teams incoming webhook | provider HMAC (base64, body only — the provider form) | provider sends none | body-hash dedup, duplicate answered without reprocessing |
| GitHub webhook | provider HMAC over the raw body | provider sends none | delivery-id dedup, idempotent dispatch |
| Chat (Slack/Teams) destination | the URL is the secret | n/a | notice title only, no state change at the receiver |

A provider that sends fresh headers is always verified fresh — a legacy body-only signature beside
fresh headers is refused, never downgraded. The fresh form is mandatory by default; only an explicit
`webhook_require_fresh=false` in Settings (a provider that cannot send the headers) reopens the legacy
form, whose replay the dedup/state doors still turn into a no-op. A safe retry after a refusal or a
processing failure sends a new timestamp and a new nonce with the same body: the nonce claim refuses
the replay, the body-hash/state dedup answers the retry without applying it twice. Refused signatures,
stale timestamps and refused replays are audited (`webhook_refused` / `webhook_replay_refused`), as is
every claimed nonce (`webhook_nonce_claimed`).
