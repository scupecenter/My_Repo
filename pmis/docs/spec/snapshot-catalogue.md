# Snapshot catalogue and manual snapshots (U-10)

Migration 3951, contract 0.15.3951. Step 1 is read only; step 2 adds one table.

## Problem
The system keeps snapshots in ten places, each with its own reader and shape. There is no single list of what exists and when it was taken, and no way to keep a one-off copy.

## What exists already (not rebuilt, not moved)
`site_snapshots`, `progress_snapshots`, `dash_snapshot_runs`, `plan_freezes` (+ `plan_freeze_rows`), `company_score_history`, `baseline_versions` (+ `baseline_entries`), `document_record_snapshots`, `document_task_snapshots`, `ps_manual_plans`. Each keeps its job, its reader and its screen. The Project Status snapshots read by `GET /project-status/snapshots` are the `progress_snapshots` rows.

## Step 1: the catalogue (read only)
`snapshot_catalogue(kind, from, to, limit, offset)`: one row per snapshot: kind, scope, taken_at, taken_by, reason, source_table, ref (the key the source's own reader takes), row_count, total. Ten kinds: site_snapshot, progress, dash_run, plan_freeze, company_score, baseline, document_record, document_task, manual_plan, manual. System Admin or `admin.settings`.
Web: Settings, Data, Snapshots, and the shared `SnapshotPicker` ("History as of"), a select over the catalogue that a screen reading history can reuse.

## Step 2: manual snapshots
- New table `public.snapshots(id, kind, scope, taken_at, payload jsonb, reason, taken_by)`. kind is manual, settings or report; payload is a JSON object of at most 2 MB; reason 3 to 1000 characters.
- Append only: an UPDATE trigger refuses changes; the definer role has SELECT and INSERT only; the app role has no grant; row level security is on with no policy.
- Doors: `admin_snapshot_take(kind, scope, payload, reason)` (System Admin or an all-regions `admin.settings` delegate, reason required, audited as `snapshot_take`) and `snapshot_get(id)`.
- Data reset: part kpi, DELETE (the plan and core text are patched idempotently; `pmis_reset_owner` gets SELECT and DELETE; row added to `docs/ops/data-reset.md`).

## Not added
No new role, no new permission key, no setting key. No source table is changed.

## Checks
API DB test `snapshot-catalogue.test.ts`; web test `SnapshotsPage.test.tsx`; route lists in `mocks/realApi.ts` and `localSignIn.test.tsx`.
