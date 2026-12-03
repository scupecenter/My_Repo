# U-24 One event writer (migration 4812)

Goal: one door for writing events into the tamper-evident log, instead of one writer per log.

- `log_event(stream, action, entity_type, entity_id, before, after, reason, site, region)`. Streams `audit` and `gate` are open. Gate events land in `audit_log` with entity type `site_gate` or `wh_gate` and the action prefixed `gate.`.
- Every other stream (security, system, unknown) is refused (deny by default). `sec_log_write` and `log_system_write` stay the only writers of those logs.
- It only calls `log_audit_write`: append-only, sealed into `audit_log_chain`, actor is the verified actor, region checked. The hash chain and the existing writers are unchanged.
- `log_streams()` lists streams, chains and writers for the one reader.
- No table, no policy, no permission key, no role, no access widening. Grants: EXECUTE to `pmis_app` and `pmis_definer`.

Not in this step: moving the callers of `site_gate_events` / `wh_gate_log` to the door, the one reader and export screen over the streams, folding history of the two gate tables into `audit_log`. Each is its own change.
