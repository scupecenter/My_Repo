# OpenTelemetry tracing, RED metrics and SLOs (item 79, migration 999698)

One observability layer over the existing health, logs, ops, api-perf,
settings, notifications, SLA, connectors and Automation
Control Tower surfaces. No parallel engine and no new dependency: the API
speaks the OpenTelemetry wire contracts directly (W3C `traceparent`
propagation, OTLP/HTTP JSON export, semantic-convention attributes).

## Activation (feature flag OFF by default)

Nothing traces, records or evaluates until an admin does both:

1. Settings > Automation > OpenTelemetry and SLO: enable
   `observability.otel_slo` (reason + step-up, audited; readiness is
   checked first — an enabled exporter needs an endpoint, burn thresholds
   must not be inverted). Rollback is the settings-engine rollback door,
   back to the registry default (flag OFF).
2. Logs > Job runs: switch the `slo_evaluator` loop on (seeded OFF,
   fail-closed).

The exporter secret is entered on the Settings screen, sealed in the secret
vault, and never displayed; there is no environment fallback. It is sent
only over TLS or to a loopback collector. The exporter speaks OTLP/HTTP JSON
(traces, metrics and logs) or OTLP/gRPC (protobuf over pinned HTTP/2,
collector port 4317), chosen in Settings; enabling it, or changing its
endpoint/protocol, runs the connection test in the same save and a failed
test refuses the save. Full delete disables the exporter, clears the
endpoint and wipes the sealed secret.
Metadata/link-local exporter endpoints and endpoints with embedded
credentials are refused, and exporter redirects are not followed. With no
exporter endpoint, spans land only in `otel_spans`.

## What is traced

- Request span per HTTP call (route template only), continuing an incoming
  `traceparent`, answering with `traceparent` + `x-trace-id` beside the
  existing `x-request-id`, linked to that request id.
- One child span per database call (`db <fingerprint>`, same safe
  fingerprint api perf uses; never argument values).
- Background-job enqueue (producer) carries the context in the payload
  under the reserved `__trace` key (stripped before the handler); queue
  processing (consumer) resumes the same trace, linked to the job id, and
  to the dead-letter item when the job dead-letters.
- One span per recorded job run, linked to its `job_runs` id.
- One connector span per outbound delivery attempt, linked to the
  connector key and delivery id; webhooks carry `traceparent` downstream.

Sampling is deterministic per trace id at `sample_rate_percent`, with
tail sampling of error traces when `tail_sample_errors` is on. Spans are
buffered and flushed through the signed `otel_flush` door like api perf
samples; a failed flush drops the batch, counted, never failing a request.
Retention is `retention_days`, purged by the flush job.

RED metrics (Rate, Errors, Duration histogram + p95) are kept per
operation in process, shown on `GET /settings/observability`, and exported
as OTLP metrics beside the traces when the exporter is on.

## SLOs and burn-rate alerts

Four SLOs, observed from the tables that already own the facts:

| SLO | Source | Target setting |
| --- | --- | --- |
| availability | `api_perf_samples` sampled, status class < 5 | `availability_target_percent` |
| latency_p95 | `api_perf_samples` within `p95_target_ms` | `availability_target_percent` |
| job_success | `job_runs` ok/failed + `durable_jobs` succeeded/dead | `job_success_target_percent` |
| connector_freshness | active `pmo_connectors` seen within `connector_max_age_hours` | `connector_freshness_target_percent` |

Burn rate = error ratio / budgeted error ratio, multi-window: **breached**
when the fast window burns at/above `burn_breach_threshold` while the slow
window burns at/above `burn_warning_threshold`; **warning** when either
window burns at/above the warning threshold; **insufficient_data** below
`min_samples` (never alerts, never counts as recovery).

Only transitions emit, into the one automation outbox
(`automation_emit_event`, canonical dedupe key per evaluation bucket):
`slo.burn_warning`, `slo.breached`, `slo.recovered`. The echo guard refuses
any evaluation whose origin is an `slo.*` event, so an automation flow
reacting to a breach cannot loop back into the evaluator. Admins are
notified through `notify_admins` at most once per `alert_repeat_hours`
while an alert stays open; the Automation Control Tower shows the burn
state beside the silent-failure alerts, and `GET /health` carries the
`slo` word (`disabled` while the flag is off, `breached` degrades).

Trace lookup: `GET /settings/observability/traces/:traceId` returns the
spans with resolved request / job_run / connector / dead-letter links.

## Exporter activation (item 39)

From Settings > Automation (OpenTelemetry and SLO section) an admin sets
the collector endpoint, sample rate, secret header name and retry
attempts, seals the exporter secret (vault envelope behind a definer
door, never returned), optionally allows a private/on-prem collector,
and runs **Test connection** (`POST /settings/observability/test-connection`).
Every probe and export resolves once and connects only to the validated
addresses (`common/pinned-https`); metadata/link-local targets are always
refused and the secret travels only over TLS or to loopback. A failed
export batch is enqueued on the one `automation_event_outbox`
(source `observability`, event `otlp_export_retry`, dedupe by body hash,
`max_attempts` from settings, exponential backoff from one minute) and
dead-letters in the same row after exhausting retries, visible with the
other dead letters. The observability service is that partition's only
consumer, claiming due rows on the flush tick; the automation flow drain
never dispatches these rows. The payload is scrubbed on success and kept
on the dead letter for replay. Clearing the secret wipes the sealed envelope.
