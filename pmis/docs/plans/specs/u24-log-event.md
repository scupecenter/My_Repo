# U-24 One event writer (migration 4812)

Goal: one door for writing events into the tamper-evident log, instead of one writer per log.

- `log_event(stream, action, entity_type, entity_id, before, after, reason, site, region)`. Streams `audit` and `gate` are open. Gate events land in `audit_log` with entity type `site_gate` or `wh_gate` and the action prefixed `gate.`.
- Every other stream (security, system, unknown) is refused (deny by default). `sec_log_write` and `log_system_write` stay the only writers of those logs.
- It only calls `log_audit_write`: append-only, sealed into `audit_log_chain`, actor is the verified actor, region checked. The hash chain and the existing writers are unchanged.
- `log_streams()` lists streams, chains and writers for the one reader.
- No table, no policy, no permission key, no role, no access widening. Grants: EXECUTE to `pmis_app` and `pmis_definer`.

Step 2 (migration 4818): `log_gate_stream`, a security-invoker read view of `site_gate_events` and `wh_gate_log` in the audit row shape, so the one log reader unions it with `audit_log` without copying gate rows into the chain (jobs recompute gate events and have no actor for `log_event`). Gate tables stay as they are.

Not in this step: the log reader route and export screen using the union, a back-fill of gate history into `audit_log` (needs its own review because it touches the chain).

## Step 3 (migration 4823): the reader route and the export
`GET /audit-log/gate-events` (`listGateEvents`) and `GET /audit-log/gate-events/export` (`exportGateEvents`) read `log_gate_stream` through `log_gate_read`, with the Audit Log's own reader scope (`log_audit_scope_json`, 403 when nothing is readable) and export right (`audit` export grant), the same row cap (422 with the count above it), and an audit row for every read, refusal and export. No new key, role or widening. The export is one synchronous CSV, not the queued job of the Audit Log export, because the gate stream is small and has no chain; moving it into the job pipeline is a later step if it grows.
Decision: gate writers are not moved to `log_event` (jobs recompute gate events and have no actor).
