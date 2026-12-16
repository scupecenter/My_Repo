# Mail outbox: retry, dead letters and the health state

All outgoing mail goes through the outbox. Each recipient becomes one row, written inside the request transaction, so a rolled-back change sends nothing. This note is the operator view of what happens after that.

## States

A row is `queued`, then `sending` while claimed, then one of:

- `sent` - accepted by the mail server.
- `retrying` - the attempt failed; the row waits and is tried again with back-off. The retry cadence is the `mail.retry_minutes` setting.
- `dead` - the retries ran out. An in-app notice goes to the administrators so a dead mail is never silent.
- `logged` - the server has no mail configuration, so the noop sender recorded the message instead of sending it.
- `suppressed` - policy refused the send (for example an address the mail policy rejects).

Sensitive mail (the email-change verification code) has its subject hidden in the outbox list, and nothing of it reaches a log.

## Worker

When jobs are enabled, the worker claims due rows in batches with a 5-minute lease, so a crashed worker never loses a row, and sends each with the configured SMTP account. STARTTLS is required and never downgraded. Each run writes a System Log job row with sent/failed counts.

## Health state and what to do

Settings > Mail shows one health state: `disabled` (mail not configured), `failing` (at least one row went dead in the last 24 hours), `verified`, or `unverified`.

When the state is `failing`: check the mail server and account under Settings > Mail first, then look at the dead rows. Dead rows are not retried automatically; after the cause is fixed, resend from the outbox or re-trigger the originating action (for example a new sign-in code).

Nothing here changes the off-by-default default, the retry setting, or any permission.
