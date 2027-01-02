# Executive weekly pack (dashboard item 7, migration 0861, contract 0.15.861)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

No new table, job, endpoint or setting: the pack is a new content kind of the existing Master export and its schedule (Settings > Data > Scheduled export).

## What the owner gets
One file, Excel or PDF, with: the dashboard KPIs, late tasks and delay attribution (the dashboard workbook), the S-curve (weekly project snapshots, last 26), the top 10 open risks (risk matrix), and the warehouse stock summary per item group (received, issued, remaining, from `wh_stock_summary`, the same numbers as the dashboard stock card). A part the caller has no view right for is left out and the file says so. Needs the dashboard export right. Figures follow the caller's own rights and regions.

## How it runs
- `POST /exports/master` with `pack: weekly` and `format: xlsx|pdf` (alone: not with parts, view or regions, else 422).
- A schedule takes the same two keys in `spec`. It starts when the owner opens Exports, or unattended while the system switch is ON, and mails the owner as any schedule does.
- PDF uses `PdfService.renderHtml` (#659). Without the engine the job fails with a clear error; Excel is unaffected.
- `export_schedule_save` is patched in place by migration 0861 (accepts `pack` and `format`, checks the mix).

## Tests
API `export-schedules.test.ts` (save, bad mixes), web `exportSchedules.test.tsx`.
