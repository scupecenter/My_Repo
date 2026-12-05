# ML-01: issues and risks link back to their source register record

The change-control feed (migration 0062) already writes `register_record_id`, `record_version` (and `blocked_gate_or_task` on issues) into the projected `issues` and `risks` tables. Nothing read them.

Built:
- Prisma `Issue` and `Risk` models now carry the columns (they exist in the database, so no migration).
- `DashboardRiskItem.record_id` (contract 0.15.5123, additive, nullable uuid) is read from `risks.register_record_id`.
- The dashboard Top open risks list links the risk code to `/registers/risks?record=<id>` when set (the same `?record=` door other screens use). No permission change: the register keeps its own view check.

Not built (remainder): resolving the typed `blocked_gate_or_task` text to a task id. It is free text in the feed, so a match would be a guess.
Tests: `pages/dashboard.test.tsx` (ML-01).
