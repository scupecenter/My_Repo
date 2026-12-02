# Plan: task and register approvals in pending decisions

Spec: `docs/specs/u02-pending-decisions-work.md`.

1. Migration 4530: `pending_decisions_work`, definer-owned, EXECUTE to the app role only.
2. API: append its rows in `PendingDecisionsService`.
3. Contract 0.15.4530, schema.d.ts, mock rows, EN and AR kind labels, kind chips.
4. Tests, docs, Arabic changelog fragment, handover and relations-map lines.
