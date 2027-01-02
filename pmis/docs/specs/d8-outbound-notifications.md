# D8: outbound notifications to a webhook or an email address

Status: built in this PR (migration 0613, contract 0.15.475). Source: the D8 spec (docs/plans/2026-11-27-spec-d8-webhooks-email-out.md). The picks below were relayed by the parent on 2026-11-28 10:08 and are listed in the PR body as assumptions to confirm.

## What it does
An admin turns on Settings > Alerts > Outbound. From then on, each new in-app notification of a chosen kind is also sent to every active destination that listens to that kind. Off by default; nothing is sent, queued or called while it is off.

## Reused, not duplicated
- Notifications table and kinds: the events are the existing notification kinds (`outbound_event_kinds()`), no second event catalogue.
- Email: the existing mail outbox (`mail_enqueue_internal`, its worker, SMTP and retry settings).
- Secret: the existing AES-256-GCM helper and key (`encryptSecret`, `TOTP_ENC_KEY`); the destination id is the authenticated data. The secret is write-only.
- Lock: the `disable_export` security lock stops all sending.
- Worker: the same pattern as the mail worker (claim with SKIP LOCKED and a lease, mark, one job_runs row `outbound_send`).

## Payload
`event`, `title`, `notification_id`, `task_id`, `link`, `at`. Never the recipient, never the body.

## Webhook
https only; the host must resolve to public addresses (loopback, private, link-local, carrier-grade NAT, unique-local, multicast are refused, checked at save and again at send); no credentials in the URL; redirects are not followed; 10 s timeout; headers `x-sham-timestamp` and `x-sham-signature: sha256=<hex>` (HMAC SHA-256 over `<timestamp>.<body>`). 3 attempts (after 1 and 5 minutes), then `dead`.

## Data
`outbound_destinations` (configuration, kept by a data reset, archived never deleted) and `outbound_deliveries` (a log, one row per destination and notification). Setting `integrations.outbound_enabled`. Every change is audited with a reason; the audit rows never hold the secret.

## Gateway example (WhatsApp, SMS, Telegram)
The app does not talk to a messenger provider. A destination of kind webhook points to a gateway the owner runs; the gateway holds the provider key and sends the message. Choose the notification kinds on each destination; the master switch is off by default, so nothing leaves the app until it is turned on.

Request body (JSON, only these fields):
```json
{"event":"task_assigned","title":"Task assigned","notification_id":"<uuid>","task_id":"<uuid>","link":"/tasks/<uuid>","at":"2026-11-29T09:00:00Z"}
```
Check the signature before acting (Node.js; reject a timestamp older than 5 minutes; compare the raw body bytes, not a re-serialised object):
```js
const { createHmac, timingSafeEqual } = require("node:crypto");
function verify(secret, timestamp, rawBody, signatureHeader) {
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(timestamp + "." + rawBody).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signatureHeader || "");
  return a.length === b.length && timingSafeEqual(a, b);
}
```
The headers are `x-sham-timestamp` and `x-sham-signature`. Answer with a 2xx status; any other answer is retried up to 3 times.

## Known limit
The address is checked just before the request, but the request resolves the name again. A name that changes its answer in between could pass the check. An egress firewall on the API host closes that gap; recommended.
