# PLC external data, read only, during draft creation (persisted)

PLC-117 PLC-118 PLC-119 PLC-120 PLC-121 PLC-122 PLC-123 PLC-124 PLC-125

Surface in its place: link from Settings > AI > Write + route `ai/plc-external`
(web and mobile, one column on narrow screens), API `ai/design48/plc-external9/*`,
plus the existing compute-only assess door `ai/write/plc-external/*`.
Stored hierarchical settings `ai48.plcExternal9` (global/tenant/project/role/user,
preview/save with reason/rollback/export/audit), off by default, live fetch off
by default with a daily cost cap of 0. Connectors, allowlists, class allowances
and kill switches come from the stored settings only; the request body cannot
supply or widen them. The connector editor (connector-register) validates a
definition and saves it as a draft record; it becomes live only when an admin
saves it into the stored settings, and enabling needs a second admin. Connector
keys live in the vault and are refused in definitions and records.
Live read is an HTTPS GET to an allowlisted host only, bounded by the stored
rate/timeout/cost caps, redirect-refusing and size-capped; facts are labelled
with source, reference, retrieval/validity, freshness and separate confidences,
conflicts show both values, and failure or absence is unavailable with manual
fallback, never an estimate. Scoped records with links/events, notification
outbox with DLQ, background trigger tick, real permission-grid checks (ai
module) with server-derived scope; request-body scope/permissions are rejected.
Migration 12076 (idempotent core, RLS forced, doors only). No external write
exists on any surface; no training use of external content.
