# Integration delivery: webhooks, mail outbox, web push (AI-3)

What an operator needs to know when something that leaves the server does not arrive. Facts here come from the worker code and the migrations named below; read them when a number matters.

## Outbound webhooks (migration 0612)

- A destination is a webhook the System Admin adds in Settings > Alerts > Outbound. The URL must be https and every address its name resolves to must be public (checked again at the moment of the call). Redirects are not followed. The secret signs the body (HMAC) and is stored encrypted, never shown again.
- Each event makes a row in `outbound_deliveries` (status `queued`). The worker takes up to 10 due rows per pass (`outbound_claim`), one attempt each, 10 seconds at most per call.
- Attempts: a webhook is tried 3 times. After the 1st failure the next try is in 1 minute, after the 2nd in 5 minutes, after the 3rd the row is marked `dead` and is not tried again. A taken row that the worker never marks (server stopped) comes due again after 2 minutes.
- Success is any HTTP 2xx. Anything else (4xx, 5xx, timeout, refused address) is a failure; `last_status` and a short `last_error` stay on the row (300 characters at most, no response body).
- The lock `disable_export` blocks every delivery.
- Where to look: Settings > Alerts > Outbound lists each destination with its counts (`queued`, `sent`, `dead`) and the latest deliveries (`GET /settings/integrations/outbound`). The job run `outbound_send` in the job log shows a pass that sent nothing: status `failed` means every webhook of that pass failed.
- A destination is archived, never deleted; an archived or switched-off destination is skipped.

## Mail outbox (migration 0054)

- Mail is written to `mail_outbox` and sent by the worker through the SMTP relay entered and switched on in Settings > Alerts > Mail (sealed secret, migration 12412; no server-environment fallback). Without it the mail is marked `logged` (not sent) and the System Log says so.
- Retry: the setting `mail.retry_minutes` (default `[1, 5, 15, 60, 240]`) lists the minutes before each new attempt of a failed mail; each wait is kept between 1 minute and 24 hours. After the last attempt, or at once when the relay refuses the mail for good, the mail is `dead` and the System Admins get an in-app notice (at most one an hour; never by mail, because the mail channel is what failed).
- Where to look: `GET /admin/mail/status` (state `disabled`, `unverified`, `verified` or `failing`; `failing` means a mail died in the last 24 hours), `GET /admin/mail/outbox` (filter by status: `queued`, `retrying`, `sending`, `sent`, `dead`, `logged`, `suppressed`), `POST /admin/mail/test` for a test mail. The System Log has one line for each attempt: `mail sent`, `mail delivery failed, retrying`, `mail given up`. Addresses are masked there.
- Give a dead mail another go: `POST /admin/mail/outbox/{id}/retry` with a reason (it goes back to `queued`).

## Web Push (migration 0255, contract 0.15.156)

- Off until the VAPID public/private keys and subject are entered and switched on in Settings > Alerts > Web push (sealed secret, migration 12412; no server-environment fallback) and the jobs are on (`JOBS_ENABLED`). Rotating them: enter new keys in Settings and save; browsers subscribed with the old public key should subscribe again (the browser, not the server, ties a subscription to the public key).
- A person turns it on for their own browser (`POST /me/push/subscribe`) and off again (`POST /me/push/unsubscribe`). Only `https` endpoints are accepted.
- The sender runs every 30 seconds. It pushes a fixed text (no notification content) to browsers that have new unread in-app notifications, 50 browsers at most per pass, with a one hour time to live.
- Cleaning up: an endpoint the push service answers 404 or 410 (the browser unsubscribed or the subscription expired) is deleted at once. Any other failure adds one to the browser's failure count, which a success resets; a browser is removed after 10 failures in a row.
- Where to look: Settings > Alerts > Web push (`GET /admin/web-push`): how many people and browsers are subscribed and when the last push went. The job run `web_push` in the job log shows failed passes.
