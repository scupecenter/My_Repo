# Engines hub completion (APPROVED-12 + PLATREV-26)

Surface in its place: `settings/engines-hub` (web page + API), stored
hierarchical settings `engines.hub` (global -> tenant -> project -> role ->
user, preview/save/rollback/export, audit), scoped records with
links/events, notification outbox and background trigger tick over the
persisted core (migration 12085, mirror byte-identical, RLS forced, no new
permission key: APPROVED-12 -> quality, PLATREV-26 -> admin.settings).
Scope is server-derived; forged scope fields are rejected.

## APPROVED-12 — unify calendar/comments/data-quality
One service per concern, one shared door per concern
(`calendar_engine`, `comment_post`, `data_quality_report`); legacy doors
(`wf_add_comment`, `reg_add_comment`) run only while their switch is off.
Operations: `engine_registry` (exactly one owner per concern, duplicate or
missing engine is a blocker), `door_migration_plan` (parity checks first,
switch with reason+audit, rollback = switch off, no data rewrite),
`quality_gate` (required checks enabled, open findings within limit).

## PLATREV-26 — integration-hub monitoring
Registry over the existing external integrations and outbound webhooks:
health, last-sync, sync lag, error rate, retry and dead-letter.
Operations: `hub_health` (per-connector score/state/alerts from stored
thresholds; off connectors are recorded, never enabled),
`retry_plan` (capped exponential backoff with deterministic jitter,
exhaustion dead-letters), `replay_decision` (dead-letter replay only with
human decision, idempotency key, valid payload, enabled connector and
replay limit). Full settings, connectors OFF by default per connector.

Guardrails: no second engine, monitoring never enables a connector or
sends a payload, replay is never automatic, silence is never approval.
