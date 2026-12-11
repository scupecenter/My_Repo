# Instant report alerts and the SMS / chat channels (C1-6)

Migrations 10281, 10282, 10283. All three switches are OFF by default. Everything lives in the one central
notifications unit; no channel is part of Connect.

## Instant alerts (10281)

An event re-evaluates an alert; firing never goes straight from a schedule. The one shared engine applies, in
order: mute, cooldown, dwell, fire. A hit whose value is still inside its dwell stays pending; once the dwell has
elapsed it fires. Every evaluation writes one row to `report_alert_hits`, apart from the scheduled delivery log
(`report_deliveries` belongs to R1-1 and is not touched here).

Settings key `reports.instant_alerts`: enabled (false), rate limit per recipient per hour (10), default dwell in
seconds (60), default cooldown in seconds (300).

- `report_alert_evaluate(p_alert_key, p_report_key, p_value, p_title, p_dwell, p_cooldown)` — the shared engine.
  Firing calls `notify_emit` with kind `report_alert_instant` and audits `report_alert_hit`. A per-recipient
  hourly rate limit is counted on the `notifications` table; a hit past the limit is logged `rate_limited`.
- `report_alert_hits_json(p_report_key, p_limit)` — the hits log of one report.
- `report_alert_hits_open_json()` — open hits only (keys and states), for the live strip and the SSE feed.
- `report_alert_mute(p_alert_key, p_until, p_reason)` — mute until a time, with a reason; audited.
- `report_alert_subscribe(p_alert_key, p_report_key)` / `report_alert_unsubscribe(...)` — subscriptions.
  The delivery log is `report_alert_hits` (LOG); subscriptions are KEEP.

API: `GET/PUT /reports/alerts/settings`, `GET /reports/alerts/stream` (SSE, 30-second tick),
`GET /reports/alerts/open`, `GET /reports/alerts/hits?reportKey=…`,
`POST /reports/alerts/{alertKey}/evaluate|mute|subscribe|unsubscribe`.

Web: `/reports/alerts` — the live strip (open hits, refreshed every 30 seconds), the hits log of one report,
subscribe and mute. The strip reads the open hits; the SSE feed carries the same feed live.

## SMS channel (10282)

Settings key `notifications.sms`: enabled (false), provider, sender id, `provider_secret_ref` (the NAME of the
stored secret only — no credential value is stored anywhere), monthly cap per recipient (10), templates in Arabic
and English (500 characters each).

- A number receives SMS only with an explicit opt-in: `sms_opt_ins` (phone, E.164, unique; KEEP).
- `sms_queue` writes one delivery row per recipient to `sms_deliveries` (phone snapshot, kind, template, status
  pending/sent/failed, provider, error; LOG). The provider adapter connected in Connect picks pending rows up and
  reports sent/failed through `sms_mark` (System Admin only); a failure is logged as a system write.
- `sms_send_test` sends a test message to one opted-in number (opt-in and cap checked).
- `sms_send_alert` queues the alert SMS to the opted-in subscribers of one alert; one failure never stops the
  others.
- `sms_deliveries_json` masks phones (first 4 characters, then `****`).
- Every message is a short template with no sensitive numbers to outside contacts.

No message is sent by this change itself: sending needs a provider connected in Connect. That is a configuration
step, not a code gap.

API: `GET/PUT /notifications/sms/settings`, `POST /notifications/sms/opt-in|test|send-alert`,
`POST /notifications/sms/deliveries/{id}/mark`, `GET /notifications/sms/deliveries`.

Web: `/notifications/sms` — consent and test, provider line with the cap, delivery log with masked phones.
Permission action `reports.notify_sms` is added to the reports module.

## Slack, Teams and WhatsApp (10283)

Settings key `notifications.channels`: enabled (false); each channel (slack, teams, whatsapp) has its own
enabled switch and its own stop switch, plus workspace/channel/team/provider/template name/secret reference;
rate limit 20 per hour per channel; templates per channel (1000 characters each).

- `channel_send(p_channel, p_report_key, p_recipient_key, p_body)` queues one delivery row in
  `channel_deliveries` (channel, recipient key, kind, body, status pending/sent/failed; LOG). A failure in one
  channel is logged and tells the owner (`channel_delivery_failed`) without dropping the other channels.
- `channel_test` queues a test message on one channel before bulk use.
- `channel_mark` (System Admin only) reports sent/failed; a failure is logged as a system write and tells the
  owner.
- `channel_recipient_prefs` (KEEP) links a user to a target per channel; `channel_pref_save` / `channel_prefs_json`.
- Messages to outside contacts carry no file, only a signed link.

API: `GET/PUT /notifications/channels/settings`, `POST /notifications/channels/send|test`,
`POST /notifications/channels/deliveries/{id}/mark`, `GET /notifications/channels/deliveries`,
`GET/PUT /notifications/channels/prefs`.

Web: `/notifications/channels` — per-channel switches, test and recipient link, delivery log.

## Data reset

`report_alert_hits`, `sms_deliveries`, `channel_deliveries` are LOG; `report_alert_subscriptions`,
`sms_opt_ins`, `channel_recipient_prefs` are KEEP.
