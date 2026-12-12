# Plan: Dismantle stream, DB and API

Owner decision Q41 (confirmed 2026-10-31): Dismantle is a fifth Site Register sub-section outside the stage mapping; CW and TE show a read-only dismantle badge. Migration 4150, contract 0.15.4150.

Checked on main first: the Dismantle register already exists (migrations 0021 and 0022: record types cw and te, rules in `dismantle_rules`, RFD, reason, supervising engineer, closing RN reference). No new table, policy, role, permission key or Setting key is needed. The reason list is already an editable register field.

1. Migration 4150 (`db/sql` and prisma mirror, byte identical): one `DISMANTLE` row per workflow version in `workflow_streams` (sort order 99). No stage points at it, so stage rails and Master templates are unchanged. New draft versions inherit it (`workflow_streams_inherit`).
2. `sites.service.ts`: `GET /sites` items get `dismantle` and a `DISMANTLE` stream status read from `register_records` (current approved version decides `closed`, rule of 0022); `?stream=DISMANTLE` lists the sites with a record. Reads run under the caller's own register rights, so a hidden register stays hidden.
3. Dashboard: the hand-added DISMANTLE entry in the streams list is skipped when the stream is real.
4. Contract, `schema.d.ts`, tests (`dismantle-stream.test.ts`, three existing tests updated for the fifth stream), spec row, HANDOVER row, Arabic changelog fragment.

Out of scope here (web): the Dismantle tab and the CW/TE badge screens.
