# Architecture audit item 45 — circuit breaker, automated dead-letter, visible refresh expiry

Migration `99993_integration_circuit_deadletter` (mirror `db/sql/99993_integration_circuit_deadletter.sql`),
carrier #4068. The event bus (#4068, 4298) already covered ordered retry and
visible dead letters with manual replay; this item completes what was missing
and duplicates nothing.

## Circuit breaker per integration

One state table, `integration_circuit_breakers`, keyed by integration:
`erp:<link id>`, `outbound:<destination id>`, `channel:<channel>`,
`intfw:<connection key>`. Shared by every API/worker instance.

- Closed: calls flow. `failure_threshold` consecutive failures open it.
- Open: calls fail fast for `open_seconds`. A claimed ERP/outbound delivery
  is deferred (`integration_circuit_defer`) without burning an attempt.
- Half-open: at most `half_open_probes` probe calls are admitted;
  `success_threshold` probe successes close it, one probe failure re-opens it.
- Settings per integration, all from screens, activation only:
  ERP link `circuit` policy (`GET|PUT /settings/integration/links/{id}/policies`,
  also accepted on link save), Connect connection `config.circuit_breaker`
  (Settings > Integrations form), `integrations.global.circuit` for outbound
  destinations/channels. Defaults: enabled, threshold 5, open 60s, probes 1,
  successes 1, alert on. Ranges are enforced in zod and in
  `integration_circuit_cfg`.
- Every open/close transition is audited (`integration_circuit_opened/closed`)
  and alerts System Admins through the central notifications unit
  (`notify_emit`, kind `alert_rule`, deduped per title per hour).
- Board + manual reset: `GET /integration/circuits`,
  `POST /integration/circuits/{key}/reset` (reason, audited).
  The Connect list shows each connection's breaker state.
- Wired call sites: ERP outbound drain, outbound webhook drain, messenger
  channel drain, Connect connection test, OAuth refresh.

## Automated dead-letter

A dead row is stamped `dead_at`, audited and alerted; after the configured
delay it is re-queued automatically up to the replay cap, and every automatic
requeue is audited and alerted. Manual requeue/replay doors stay.

- Automation event bus: `automation.orchestration`
  `outbox_dead_letter_auto` (off by default, the bus activation lock),
  `outbox_dead_letter_delay_minutes` (60), `outbox_dead_letter_max_replays`
  (3) — Settings > Automation. The drain re-queues due dead rows first.
- ERP deliveries: the link `dlq` policy (9576) now measures the interval
  from `dead_at` (not creation) and audits/alerts; new links default to
  `interval` requeue, 24h, cap 3.
- Outbound deliveries: `integrations.global.dead_letter`
  `{enabled, delay_minutes, max_replays}` (defaults on, 60, 3), swept by
  `outbound_deadletter_auto()` on the outbound worker tick. Channel
  deliveries share the same table and sweep.

## Refresh-token expiry is visible, never silent

`intfw_connections` gains `oauth_refresh_status`
(`unknown|ok|expired|failed`), `oauth_refresh_expires_at` (from the
provider's `refresh_expires_in` when stated), `oauth_refresh_failed_at` and
`oauth_refresh_error`. A failed or missing refresh token is recorded through
`intfw_oauth_refresh_failed`: connection row updated, `intfw_events` row,
audit row, System Admin alert. The Connect list shows the status, expiry and
error; a successful connect/refresh clears them back to `ok`.
